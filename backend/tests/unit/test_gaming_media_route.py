from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from src.api.routes import gaming


def _request(range_header: str | None = None) -> Request:
    headers = [(b"range", range_header.encode())] if range_header else []
    return Request(
        {
            "type": "http",
            "method": "GET",
            "scheme": "http",
            "path": "/gaming/projects/project-1/media",
            "query_string": b"",
            "headers": headers,
            "server": ("testserver", 80),
            "client": ("127.0.0.1", 1234),
            "http_version": "1.1",
        }
    )


def _configure_owned_local_source(monkeypatch, path: Path):
    monkeypatch.setattr(gaming, "get_authenticated_user_id", lambda *_: "owner")
    monkeypatch.setattr(gaming, "_require_gaming", AsyncMock())
    monkeypatch.setattr(
        gaming.GamingProjectRepository,
        "get",
        AsyncMock(return_value={"id": "project-1", "task_id": "source-task"}),
    )
    monkeypatch.setattr(
        gaming.TaskRepository,
        "get_task_by_id",
        AsyncMock(
            return_value={
                "id": "source-task",
                "user_id": "owner",
                "source_url": "upload://owned.mp4",
            }
        ),
    )
    monkeypatch.setattr(
        gaming,
        "get_stored_upload",
        AsyncMock(return_value=SimpleNamespace(user_id="owner", storage_reference=None)),
    )
    monkeypatch.setattr(gaming, "local_upload_path", lambda _url: path)


@pytest.mark.asyncio
async def test_local_source_media_streams_only_owned_upload_and_honors_range(
    monkeypatch, tmp_path
):
    source = tmp_path / "owned.mp4"
    source.write_bytes(b"0123456789")
    _configure_owned_local_source(monkeypatch, source)

    response = await gaming.get_gaming_project_media(
        "project-1", _request("bytes=2-5"), db=AsyncMock()
    )
    messages = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        messages.append(message)

    await response(_request("bytes=2-5").scope, receive, send)

    start = messages[0]
    headers = dict(start["headers"])
    assert start["status"] == 206
    assert headers[b"content-range"] == b"bytes 2-5/10"
    assert headers[b"cache-control"] == b"private, no-store"
    assert b"".join(message.get("body", b"") for message in messages) == b"2345"


@pytest.mark.asyncio
async def test_foreign_upload_is_not_exposed(monkeypatch, tmp_path):
    source = tmp_path / "owned.mp4"
    source.write_bytes(b"video")
    _configure_owned_local_source(monkeypatch, source)
    monkeypatch.setattr(
        gaming,
        "get_stored_upload",
        AsyncMock(return_value=SimpleNamespace(user_id="someone-else", storage_reference=None)),
    )

    with pytest.raises(HTTPException) as exc:
        await gaming.get_gaming_project_media("project-1", _request(), db=AsyncMock())

    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_feature_flag_is_checked_before_project_lookup(monkeypatch):
    monkeypatch.setattr(gaming, "get_authenticated_user_id", lambda *_: "owner")
    monkeypatch.setattr(
        gaming,
        "_require_gaming",
        AsyncMock(side_effect=HTTPException(status_code=403, detail="Gaming module is not available")),
    )
    project_lookup = AsyncMock()
    monkeypatch.setattr(gaming.GamingProjectRepository, "get", project_lookup)

    with pytest.raises(HTTPException) as exc:
        await gaming.get_gaming_project_media("project-1", _request(), db=AsyncMock())

    assert exc.value.status_code == 403
    project_lookup.assert_not_awaited()
