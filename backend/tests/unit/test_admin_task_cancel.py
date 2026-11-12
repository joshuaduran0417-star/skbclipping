from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from src.api.routes import tasks


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["queued", "processing", "pending"])
async def test_cancel_endpoint_allows_admin_to_cancel_another_users_task(
    monkeypatch, status
):
    task = {"id": "task-1", "user_id": "owner-1", "status": status}
    db = SimpleNamespace()
    task_repo = SimpleNamespace(update_task_status=AsyncMock(return_value=True))

    class TaskServiceStub:
        def __init__(self, _db):
            self.task_repo = task_repo

    redis_client = SimpleNamespace(setex=AsyncMock(), aclose=AsyncMock())
    monkeypatch.setattr(tasks, "TaskService", TaskServiceStub)
    monkeypatch.setattr(
        tasks,
        "_load_task_for_user",
        AsyncMock(return_value=("admin-1", task)),
    )
    monkeypatch.setattr(tasks, "user_is_admin", AsyncMock(return_value=True))
    monkeypatch.setattr(tasks.redis, "Redis", lambda **_kwargs: redis_client)

    result = await tasks.cancel_task("task-1", SimpleNamespace(), db)

    assert result == {
        "message": "Task cancellation requested",
        "status": "cancelled",
        "cancelled": True,
    }
    redis_client.setex.assert_awaited_once_with("task_cancel:task-1", 3600, "1")
    task_repo.update_task_status.assert_awaited_once_with(
        db,
        "task-1",
        "cancelled",
        progress=0,
        progress_message="Cancelled by administrator",
        expected_statuses=["queued", "processing", "pending"],
    )


@pytest.mark.asyncio
async def test_cancel_endpoint_does_not_allow_non_admin_to_cancel_other_user_task(
    monkeypatch,
):
    task = {"id": "task-1", "user_id": "owner-1", "status": "processing"}
    task_repo = SimpleNamespace(update_task_status=AsyncMock())

    class TaskServiceStub:
        def __init__(self, _db):
            self.task_repo = task_repo

    monkeypatch.setattr(tasks, "TaskService", TaskServiceStub)
    monkeypatch.setattr(
        tasks,
        "_load_task_for_user",
        AsyncMock(return_value=("user-1", task)),
    )
    monkeypatch.setattr(tasks, "user_is_admin", AsyncMock(return_value=False))

    with pytest.raises(HTTPException) as exc:
        await tasks.cancel_task("task-1", SimpleNamespace(), SimpleNamespace())

    assert exc.value.status_code == 403
    assert exc.value.detail == "Not authorized for this task"
    task_repo.update_task_status.assert_not_awaited()


@pytest.mark.asyncio
async def test_cancel_endpoint_does_not_check_admin_for_task_owner(monkeypatch):
    task = {"id": "task-1", "user_id": "user-1", "status": "queued"}
    task_repo = SimpleNamespace(update_task_status=AsyncMock(return_value=True))

    class TaskServiceStub:
        def __init__(self, _db):
            self.task_repo = task_repo

    redis_client = SimpleNamespace(setex=AsyncMock(), aclose=AsyncMock())
    is_admin = AsyncMock()
    monkeypatch.setattr(tasks, "TaskService", TaskServiceStub)
    monkeypatch.setattr(
        tasks,
        "_load_task_for_user",
        AsyncMock(return_value=("user-1", task)),
    )
    monkeypatch.setattr(tasks, "user_is_admin", is_admin)
    monkeypatch.setattr(tasks.redis, "Redis", lambda **_kwargs: redis_client)

    result = await tasks.cancel_task("task-1", SimpleNamespace(), SimpleNamespace())

    assert result["cancelled"] is True
    is_admin.assert_not_awaited()
    assert (
        task_repo.update_task_status.await_args.kwargs["progress_message"]
        == "Cancelled by user"
    )
