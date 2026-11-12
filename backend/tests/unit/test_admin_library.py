from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from src.api.routes import admin


@pytest.mark.asyncio
async def test_admin_library_returns_user_identity_and_all_tasks(monkeypatch):
    user = {"id": "target-user", "email": "target@example.com", "name": "Target"}
    tasks = [{"id": f"task-{index}"} for index in range(75)]
    result = SimpleNamespace(
        mappings=lambda: SimpleNamespace(first=lambda: user)
    )
    db = SimpleNamespace(execute=AsyncMock(return_value=result))
    require_admin = AsyncMock(return_value="admin-user")

    class TaskServiceStub:
        def __init__(self, _db):
            pass

        async def get_user_tasks(self, user_id, *, limit):
            assert user_id == "target-user"
            assert limit is None
            return tasks

    monkeypatch.setattr(admin, "require_admin_user", require_admin)
    monkeypatch.setattr(admin, "TaskService", TaskServiceStub)

    response = await admin.get_user_library(
        "target-user", SimpleNamespace(), db
    )

    assert response == {"user": user, "tasks": tasks, "total": 75}
    require_admin.assert_awaited_once()


@pytest.mark.asyncio
async def test_admin_library_returns_not_found_for_unknown_user(monkeypatch):
    result = SimpleNamespace(
        mappings=lambda: SimpleNamespace(first=lambda: None)
    )
    db = SimpleNamespace(execute=AsyncMock(return_value=result))
    monkeypatch.setattr(
        admin, "require_admin_user", AsyncMock(return_value="admin-user")
    )

    with pytest.raises(HTTPException) as exc:
        await admin.get_user_library("missing", SimpleNamespace(), db)

    assert exc.value.status_code == 404
    assert exc.value.detail == "User not found"
