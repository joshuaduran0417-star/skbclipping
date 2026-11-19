from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.repositories.live_session_repository import LiveSessionRepository
from src.workers import live_capture as live_worker
from src.workers import live_sweep


@asynccontextmanager
async def _db_context(db):
    yield db


def _sql(db) -> str:
    return str(db.execute.await_args.args[0])


def _patch_worker(monkeypatch, repository, *, started_at):
    session = {
        "id": "s1",
        "user_id": "owner",
        "status": "recording",
        "source_url": "https://www.twitch.tv/example",
        "interval_seconds": 300,
        "clip_length": "auto",
        "clips_per_interval": 1,
        "started_at": started_at.isoformat(),
    }
    repository.get = AsyncMock(return_value=session)
    repository.should_stop = AsyncMock(return_value=False)
    repository.start_capture = AsyncMock(return_value=True)
    repository.set_source_video_id = AsyncMock()
    repository.list_segments = AsyncMock(return_value=[])
    repository.finish = AsyncMock()
    repository.touch = AsyncMock()
    monkeypatch.setattr(live_worker, "LiveSessionRepository", lambda: repository)
    monkeypatch.setattr(live_worker, "AsyncSessionLocal", lambda: _db_context(object()))
    monkeypatch.setattr(
        live_worker,
        "resolve_live_inputs",
        lambda _url: ([("https://x/y.m3u8", "av")], "T", None, None),
    )
    monkeypatch.setattr(live_worker, "set_trace_id", lambda *_: None)
    monkeypatch.setattr(live_worker, "set_user_id", lambda *_: None)
    monkeypatch.setattr(
        live_worker,
        "get_config",
        lambda: SimpleNamespace(temp_dir="/tmp"),
    )
    monkeypatch.setattr(live_worker, "segment_path", lambda *_: __import__("pathlib").Path("/tmp/x.mp4"))
    return session


async def test_cancel_after_deadline_closes_session(monkeypatch):
    repository = LiveSessionRepository()
    _patch_worker(monkeypatch, repository, started_at=datetime.now(timezone.utc) - timedelta(hours=13))
    monkeypatch.setattr(live_worker, "_is_stop_requested", AsyncMock(side_effect=asyncio.CancelledError))
    with pytest.raises(asyncio.CancelledError):
        await live_worker.capture_live_session({}, "s1")
    repository.finish.assert_awaited_once()
    assert repository.finish.await_args.kwargs == {
        "status": "error", "error": live_worker.MAX_TIME_ERROR,
    }


async def test_cancel_by_shutdown_leaves_session_for_retry(monkeypatch):
    repository = LiveSessionRepository()
    _patch_worker(monkeypatch, repository, started_at=datetime.now(timezone.utc))
    monkeypatch.setattr(live_worker, "_is_stop_requested", AsyncMock(side_effect=asyncio.CancelledError))
    with pytest.raises(asyncio.CancelledError):
        await live_worker.capture_live_session({}, "s1")
    repository.finish.assert_not_awaited()


async def test_initial_read_failure_finishes_with_error(monkeypatch):
    repository = LiveSessionRepository()
    _patch_worker(monkeypatch, repository, started_at=datetime.now(timezone.utc))
    repository.get = AsyncMock(side_effect=RuntimeError("db down"))
    result = await live_worker.capture_live_session({}, "s1")
    assert result == {"session_id": "s1", "status": "error"}
    repository.finish.assert_awaited_once()
    assert repository.finish.await_args.kwargs["error"] == live_worker.UNEXPECTED_ERROR


async def test_config_failure_finishes_with_error(monkeypatch):
    repository = LiveSessionRepository()
    _patch_worker(monkeypatch, repository, started_at=datetime.now(timezone.utc))
    monkeypatch.setattr(
        live_worker, "get_config", lambda: (_ for _ in ()).throw(RuntimeError("boom"))
    )
    result = await live_worker.capture_live_session({}, "s1")
    assert result["status"] == "error"
    assert repository.finish.await_args.kwargs["status"] == "error"


class _FakeProcess:
    def __init__(self):
        self.returncode = None

    async def wait(self):
        self.returncode = 0
        return 0


async def test_stop_process_failure_still_finishes(monkeypatch):
    repository = LiveSessionRepository()
    _patch_worker(monkeypatch, repository, started_at=datetime.now(timezone.utc))
    monkeypatch.setattr(live_worker, "_is_stop_requested", AsyncMock(return_value=False))
    monkeypatch.setattr(live_worker, "build_capture_command", lambda *a, **k: ["ffmpeg"])
    monkeypatch.setattr(
        live_worker.asyncio, "create_subprocess_exec", AsyncMock(return_value=_FakeProcess())
    )
    monkeypatch.setattr(
        live_worker, "_handle_ready_segments", AsyncMock(side_effect=RuntimeError("boom"))
    )
    monkeypatch.setattr(live_worker, "_stop_process", AsyncMock(side_effect=RuntimeError("stop")))
    result = await live_worker.capture_live_session({}, "s1")
    assert result["status"] == "error"
    repository.finish.assert_awaited_once()


async def test_capture_loop_touches_session(monkeypatch):
    repository = LiveSessionRepository()
    _patch_worker(monkeypatch, repository, started_at=datetime.now(timezone.utc))
    repository.touch = AsyncMock(side_effect=RuntimeError("db down"))
    monkeypatch.setattr(live_worker, "HEARTBEAT_SECONDS", 0)
    monkeypatch.setattr(live_worker, "_is_stop_requested", AsyncMock(return_value=False))
    monkeypatch.setattr(live_worker, "build_capture_command", lambda *a, **k: ["ffmpeg"])
    monkeypatch.setattr(
        live_worker.asyncio, "create_subprocess_exec", AsyncMock(return_value=_FakeProcess())
    )
    monkeypatch.setattr(live_worker, "_handle_ready_segments", AsyncMock(return_value=0))
    result = await live_worker.capture_live_session({}, "s1")
    assert result["status"] == "completed"
    assert repository.touch.await_count >= 1
    assert repository.finish.await_args.kwargs["status"] == "completed"


def _patch_sweep(monkeypatch, rows, *, close=None):
    repository = LiveSessionRepository()
    repository.list_stale_sessions = AsyncMock(return_value=rows)
    repository.close_orphaned = close or AsyncMock(return_value="error")
    monkeypatch.setattr(live_sweep, "LiveSessionRepository", lambda: repository)
    monkeypatch.setattr(live_sweep, "AsyncSessionLocal", lambda: _db_context(object()))
    return repository


def _row(status):
    return {"id": "s1", "user_id": "u", "status": status, "stop_requested": False}


async def test_sweep_skips_queued_with_job(monkeypatch):
    repository = _patch_sweep(monkeypatch, [_row("queued")])
    redis = SimpleNamespace(exists=AsyncMock(return_value=1))
    result = await live_sweep.sweep_orphaned_live_sessions({"redis": redis})
    redis.exists.assert_awaited_once_with("arq:job:live:s1", "arq:in-progress:live:s1")
    repository.close_orphaned.assert_not_awaited()
    assert result == {"checked": 1, "closed": 0, "skipped": 1}


async def test_sweep_skips_queued_when_redis_fails(monkeypatch):
    repository = _patch_sweep(monkeypatch, [_row("queued")])
    redis = SimpleNamespace(exists=AsyncMock(side_effect=ConnectionError("down")))
    result = await live_sweep.sweep_orphaned_live_sessions({"redis": redis})
    repository.close_orphaned.assert_not_awaited()
    assert result["skipped"] == 1


async def test_sweep_closes_queued_without_job(monkeypatch):
    repository = _patch_sweep(monkeypatch, [_row("queued")])
    redis = SimpleNamespace(exists=AsyncMock(return_value=0))
    result = await live_sweep.sweep_orphaned_live_sessions({"redis": redis})
    assert repository.close_orphaned.await_args.kwargs["statuses"] == ("queued",)
    assert result == {"checked": 1, "closed": 1, "skipped": 0}


async def test_sweep_closes_stale_recording_without_redis(monkeypatch):
    repository = _patch_sweep(monkeypatch, [_row("recording")])
    redis = SimpleNamespace(exists=AsyncMock())
    result = await live_sweep.sweep_orphaned_live_sessions({"redis": redis})
    redis.exists.assert_not_awaited()
    kwargs = repository.close_orphaned.await_args.kwargs
    assert kwargs["statuses"] == ("recording", "stopping")
    assert kwargs["stale_seconds"] == live_sweep.LIVE_STALE_SECONDS
    assert result["closed"] == 1


async def test_sweep_race_does_not_count_close(monkeypatch):
    _patch_sweep(monkeypatch, [_row("recording")], close=AsyncMock(return_value=None))
    result = await live_sweep.sweep_orphaned_live_sessions({"redis": SimpleNamespace()})
    assert result == {"checked": 1, "closed": 0, "skipped": 0}


async def test_close_orphaned_sql_is_conditional():
    db = SimpleNamespace(
        execute=AsyncMock(
            return_value=SimpleNamespace(scalar_one_or_none=lambda: "completed")
        ),
        commit=AsyncMock(),
    )
    final = await LiveSessionRepository().close_orphaned(
        db, "s1", statuses=("recording", "stopping"), stale_seconds=300, error="x"
    )
    sql = _sql(db)
    assert final == "completed"
    assert "updated_at < NOW() - make_interval(secs => :stale_seconds)" in sql
    assert "WHEN stop_requested AND status = 'queued' THEN 'cancelled'" in sql
    assert "WHEN stop_requested THEN 'completed'" in sql
    assert db.execute.await_args.args[1]["statuses"] == ["recording", "stopping"]
    db.commit.assert_awaited_once()


async def test_touch_sql_limits_to_active_capture():
    db = SimpleNamespace(execute=AsyncMock(), commit=AsyncMock())
    await LiveSessionRepository().touch(db, "s1")
    assert "status IN ('recording', 'stopping')" in _sql(db)
    db.commit.assert_awaited_once()
