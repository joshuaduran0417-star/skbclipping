from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.repositories.task_repository import TaskRepository


@pytest.mark.asyncio
async def test_user_task_query_can_return_all_tasks_without_limit():
    @asynccontextmanager
    async def begin_nested():
        yield

    result = SimpleNamespace(fetchall=lambda: [])
    db = SimpleNamespace(
        begin_nested=begin_nested,
        execute=AsyncMock(return_value=result),
    )

    assert await TaskRepository.get_user_tasks(db, "target-user", limit=None) == []

    statement, params = db.execute.await_args.args
    assert "WHERE t.user_id = :user_id" in str(statement)
    assert "LIMIT :limit" not in str(statement)
    assert "{limit_clause}" not in str(statement)
    assert params == {"user_id": "target-user"}


@pytest.mark.asyncio
async def test_user_task_query_binds_the_default_limit():
    @asynccontextmanager
    async def begin_nested():
        yield

    result = SimpleNamespace(fetchall=lambda: [])
    db = SimpleNamespace(
        begin_nested=begin_nested,
        execute=AsyncMock(return_value=result),
    )

    assert await TaskRepository.get_user_tasks(db, "target-user") == []

    statement, params = db.execute.await_args.args
    assert "LIMIT :limit" in str(statement)
    assert "{limit_clause}" not in str(statement)
    assert params == {"user_id": "target-user", "limit": 50}


@pytest.mark.asyncio
async def test_user_task_summaries_include_processing_progress():
    @asynccontextmanager
    async def begin_nested():
        yield

    row = SimpleNamespace(
        id="task-1",
        user_id="target-user",
        source_id="source-1",
        source_title="Interview",
        source_type="youtube",
        source_url="https://youtube.com/watch?v=abcdefghijk",
        status="processing",
        progress=45,
        progress_message="Analyzing content with AI...",
        processing_mode="fast",
        completion_notification_sent_at=None,
        clips_count=0,
        top_virality_score=None,
        cover_clip_id=None,
        workflow="highlights",
        workflow_plan=None,
        created_at=None,
        updated_at=None,
    )
    result = SimpleNamespace(fetchall=lambda: [row])
    db = SimpleNamespace(
        begin_nested=begin_nested,
        execute=AsyncMock(return_value=result),
    )

    tasks = await TaskRepository.get_user_tasks(db, "target-user")

    assert tasks[0]["progress"] == 45
    assert tasks[0]["progress_message"] == "Analyzing content with AI..."
