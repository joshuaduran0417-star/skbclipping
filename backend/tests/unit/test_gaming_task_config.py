from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from src.api.routes import tasks
from src.gaming.layout import GamingLayoutConfig, Rect


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "scheme": "http",
            "path": "/tasks/",
            "query_string": b"",
            "headers": [],
            "server": ("testserver", 80),
            "client": ("127.0.0.1", 1234),
            "http_version": "1.1",
        }
    )


def _valid_config() -> dict:
    return GamingLayoutConfig(
        camera_rect=Rect(x=0.1, y=0.05, width=0.3, height=0.25),
        gameplay_rect=Rect(x=0.05, y=0.4, width=0.9, height=0.55),
    ).model_dump(mode="json")


def _project(config: dict | None = None) -> dict:
    return {
        "id": "project-1",
        "task_id": "source-task",
        "config": config if config is not None else _valid_config(),
    }


def _source_task(url: str = "upload://owned.mp4", user_id: str = "owner") -> dict:
    return {"id": "source-task", "user_id": user_id, "source_url": url}


@pytest.mark.asyncio
async def test_generation_snapshots_a_valid_owned_project_layout(monkeypatch):
    monkeypatch.setattr(tasks.feature_flags, "is_enabled", AsyncMock(return_value=True))
    monkeypatch.setattr(
        tasks.GamingProjectRepository,
        "get",
        AsyncMock(return_value=_project()),
    )
    monkeypatch.setattr(
        tasks.TaskRepository,
        "get_task_by_id",
        AsyncMock(return_value=_source_task()),
    )

    layout = await tasks._gaming_layout_for_generation(
        AsyncMock(), _request(), "owner", "project-1", "upload://owned.mp4"
    )

    assert layout == {"project_id": "project-1", "config": _valid_config()}


@pytest.mark.asyncio
async def test_generation_requires_flag_and_exact_owned_uploaded_source(monkeypatch):
    monkeypatch.setattr(tasks.feature_flags, "is_enabled", AsyncMock(return_value=False))
    project_lookup = AsyncMock()
    monkeypatch.setattr(tasks.GamingProjectRepository, "get", project_lookup)

    with pytest.raises(HTTPException) as disabled:
        await tasks._gaming_layout_for_generation(
            AsyncMock(), _request(), "owner", "project-1", "upload://owned.mp4"
        )
    assert disabled.value.status_code == 403
    project_lookup.assert_not_awaited()

    monkeypatch.setattr(tasks.feature_flags, "is_enabled", AsyncMock(return_value=True))
    monkeypatch.setattr(
        tasks.GamingProjectRepository,
        "get",
        AsyncMock(return_value=_project()),
    )
    monkeypatch.setattr(
        tasks.TaskRepository,
        "get_task_by_id",
        AsyncMock(return_value=_source_task(url="upload://different.mp4")),
    )
    with pytest.raises(HTTPException) as mismatched:
        await tasks._gaming_layout_for_generation(
            AsyncMock(), _request(), "owner", "project-1", "upload://owned.mp4"
        )
    assert mismatched.value.status_code == 422


@pytest.mark.asyncio
async def test_generation_rejects_empty_or_invalid_saved_layout(monkeypatch):
    monkeypatch.setattr(tasks.feature_flags, "is_enabled", AsyncMock(return_value=True))
    monkeypatch.setattr(
        tasks.GamingProjectRepository,
        "get",
        AsyncMock(return_value=_project({})),
    )
    monkeypatch.setattr(
        tasks.TaskRepository,
        "get_task_by_id",
        AsyncMock(return_value=_source_task()),
    )

    with pytest.raises(HTTPException) as invalid:
        await tasks._gaming_layout_for_generation(
            AsyncMock(), _request(), "owner", "project-1", "upload://owned.mp4"
        )
    assert invalid.value.status_code == 422
