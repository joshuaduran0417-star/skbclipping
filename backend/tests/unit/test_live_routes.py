from contextlib import asynccontextmanager
import logging
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
import pytest

from src.api.routes import live
from src.database import get_db
from src.repositories.live_session_repository import LiveSessionRepository


@pytest.fixture
async def live_client(monkeypatch):
    session = {
        "id": "a" * 32,
        "user_id": "owner",
        "source_url": "https://twitch.tv/example",
        "source_type": "twitch",
        "status": "queued",
        "interval_seconds": 300,
        "clips_per_interval": 1,
        "clip_length": "auto",
    }
    db = SimpleNamespace(rollback=AsyncMock())
    app = FastAPI()
    app.include_router(live.router)
    app.dependency_overrides[get_db] = lambda: db

    @asynccontextmanager
    async def no_op_allowance_guard(*_args, **_kwargs):
        yield

    class BillingStub:
        async def assert_can_create_task(self, _user_id):
            return None

    monkeypatch.setattr(
        live, "resolve_authenticated_user_id", AsyncMock(return_value="owner")
    )
    monkeypatch.setattr(live, "generation_allowance_guard", no_op_allowance_guard)
    monkeypatch.setattr(live, "BillingService", lambda *_args, **_kwargs: BillingStub())
    monkeypatch.setattr(live.repository, "create", AsyncMock(return_value=session))
    monkeypatch.setattr(live.repository, "get", AsyncMock(return_value=session))
    monkeypatch.setattr(live.repository, "set_worker_job", AsyncMock())
    monkeypatch.setattr(live.repository, "finish", AsyncMock())
    monkeypatch.setattr(live.repository, "list_for_user", AsyncMock(return_value=[]))
    monkeypatch.setattr(live.repository, "list_segments", AsyncMock(return_value=[]))
    monkeypatch.setattr(live.repository, "get_tasks_with_clips", AsyncMock(return_value={}))
    monkeypatch.setattr(live.JobQueue, "enqueue_job", AsyncMock(return_value="job-1"))

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client, session, db


async def test_start_live_session_enqueues_capture_job(live_client):
    client, session, db = live_client

    response = await client.post(
        "/live/sessions",
        json={
            "source_url": "https://twitch.tv/example",
            "interval_seconds": 300,
            "clips_per_interval": 1,
            "clip_length": "auto",
        },
    )

    assert response.status_code == 200
    assert response.json()["id"] == session["id"]
    live.JobQueue.enqueue_job.assert_awaited_once_with(
        "capture_live_session",
        session["id"],
        _queue_name="supoclip_live",
        _job_id=f"live:{session['id']}",
    )
    live.repository.set_worker_job.assert_awaited_once_with(
        db, session["id"], "job-1"
    )


async def test_start_live_session_rejects_unsupported_source(live_client):
    client, _session, _db = live_client

    response = await client.post(
        "/live/sessions",
        json={"source_url": "https://example.com/live"},
    )

    assert response.status_code == 422
    live.repository.create.assert_not_awaited()
    live.JobQueue.enqueue_job.assert_not_awaited()


async def test_start_live_session_marks_error_when_worker_is_unavailable(
    live_client, caplog
):
    client, session, db = live_client
    live.JobQueue.enqueue_job.side_effect = ConnectionError("queue unavailable")

    with caplog.at_level(logging.ERROR, logger=live.__name__):
        response = await client.post(
            "/live/sessions",
            json={"source_url": "https://twitch.tv/example"},
        )

    assert response.status_code == 503
    assert response.json()["detail"] == (
        "The live capture worker is unavailable. Please try again shortly."
    )
    live.repository.finish.assert_awaited_once_with(
        db,
        session["id"],
        status="error",
        error="The live capture worker could not be started. Please try again.",
    )
    assert "Could not enqueue Live capture session" in caplog.text


async def test_live_session_details_batch_task_and_clip_lookup(live_client):
    client, session, db = live_client
    live.repository.list_segments.return_value = [
        {"id": "segment-1", "task_id": "task-1"},
        {"id": "segment-2", "task_id": "task-1"},
        {"id": "segment-3", "task_id": None},
    ]
    task = {"id": "task-1", "status": "completed", "clips": []}
    live.repository.get_tasks_with_clips.return_value = {"task-1": task}

    response = await client.get(f"/live/sessions/{session['id']}")

    assert response.status_code == 200
    assert [segment["task"] for segment in response.json()["segments"]] == [
        task, task, None
    ]
    live.repository.get_tasks_with_clips.assert_awaited_once_with(db, ["task-1"])


async def test_repository_groups_live_task_clips_in_one_query():
    rows = [
        {
            "task_id": "task-1",
            "task_status": "completed",
            "created_at": None,
            "updated_at": None,
            "clip_id": "clip-1",
            "hook_title": "A strong hook",
            "text": "Clip transcript",
            "duration": 30,
            "virality_score": 87,
            "clip_order": 0,
        },
        {
            "task_id": "task-2",
            "task_status": "processing",
            "created_at": None,
            "updated_at": None,
            "clip_id": None,
            "hook_title": None,
            "text": None,
            "duration": None,
            "virality_score": None,
            "clip_order": None,
        },
    ]
    result = SimpleNamespace(
        mappings=lambda: SimpleNamespace(all=lambda: rows)
    )
    db = SimpleNamespace(execute=AsyncMock(return_value=result))

    tasks = await LiveSessionRepository().get_tasks_with_clips(
        db, ["task-1", "task-2"]
    )

    assert tasks == {
        "task-1": {
            "id": "task-1",
            "status": "completed",
            "created_at": None,
            "updated_at": None,
            "clips": [{
                "id": "clip-1",
                "hook_title": "A strong hook",
                "text": "Clip transcript",
                "duration": 30,
                "virality_score": 87,
                "video_url": "/tasks/task-1/clips/clip-1/file",
            }],
        },
        "task-2": {
            "id": "task-2",
            "status": "processing",
            "created_at": None,
            "updated_at": None,
            "clips": [],
        },
    }
    db.execute.assert_awaited_once()
