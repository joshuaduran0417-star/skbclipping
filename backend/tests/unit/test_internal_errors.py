import logging
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

from src import video_utils
from src.api import errors
from src.api.errors import EMAIL_UNAVAILABLE_DETAIL, INTERNAL_ERROR_DETAIL, internal_error
from src.api.routes import account, media, tasks
from src.config import Config
from src.database import get_db
from src.main import create_app
from src.services.verification_email_service import VerificationEmailService

SECRET = "postgresql://user:secret@db/x"


def _boom(*args, **kwargs):
    raise RuntimeError(SECRET)


async def _aboom(*args, **kwargs):
    raise RuntimeError(SECRET)


def _setup_tasks_list(monkeypatch):
    monkeypatch.setattr(tasks, "_get_user_id_from_headers", AsyncMock(return_value="user-1"))
    monkeypatch.setattr(tasks, "TaskService", lambda db: SimpleNamespace(get_user_tasks=_aboom))


def _setup_task_clips(monkeypatch):
    monkeypatch.setattr(tasks, "_require_task_reader", AsyncMock(return_value=("user-1", {})))
    monkeypatch.setattr(tasks, "TaskService", lambda db: SimpleNamespace(get_task_with_clips=_aboom))


def _setup_metrics(monkeypatch):
    monkeypatch.setattr(tasks, "require_admin_user", AsyncMock(return_value=None))
    monkeypatch.setattr(tasks, "TaskService", lambda db: SimpleNamespace(get_performance_metrics=_aboom))


def _setup_fonts(monkeypatch):
    monkeypatch.setattr(media, "_get_authenticated_user_id", AsyncMock(return_value="user-1"))
    monkeypatch.setattr(media, "FONTS_DIR", SimpleNamespace(exists=lambda: True))
    monkeypatch.setattr(media, "list_available_fonts", _boom)


def _setup_transitions(monkeypatch):
    monkeypatch.setattr(video_utils, "get_available_transitions", _boom)


CASES = [
    ("/tasks/", _setup_tasks_list, 500),
    ("/tasks/task-1/clips", _setup_task_clips, 500),
    ("/tasks/metrics/performance", _setup_metrics, 500),
    ("/fonts", _setup_fonts, 500),
    ("/transitions", _setup_transitions, 500),
    ("/health/redis", None, 200),
]


@pytest.mark.parametrize("path,setup,status", CASES)
async def test_route_hides_exception_text(monkeypatch, path, setup, status):
    adapter = SimpleNamespace(get_pool=AsyncMock(side_effect=RuntimeError(SECRET)))
    if setup:
        setup(monkeypatch)
    app = create_app(config=Config(), queue_adapter=adapter)
    app.dependency_overrides[get_db] = lambda: SimpleNamespace()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get(path)
    assert response.status_code == status
    assert "secret" not in response.text
    assert response.headers["x-trace-id"]
    body = response.json()
    if path == "/health/redis":
        assert body == {"status": "unhealthy", "redis": "disconnected"}
    else:
        assert body["detail"] == INTERNAL_ERROR_DETAIL
        assert body["trace_id"] == response.headers["x-trace-id"]


def test_helper_logs_traceback(caplog):
    exc = RuntimeError(SECRET)
    with caplog.at_level(logging.ERROR, logger=errors.logger.name):
        result = internal_error("retrieving widgets", exc)
    assert result.status_code == 500
    assert result.detail == INTERNAL_ERROR_DETAIL
    records = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert len(records) == 1
    assert records[0].exc_info[1] is exc
    assert "retrieving widgets" in records[0].getMessage()


async def test_email_runtime_error_is_generic(monkeypatch):
    user = SimpleNamespace(id="user-1", email="owner@example.com", emailVerified=False, first_name="Ada", name="Ada")
    result = SimpleNamespace(scalar_one_or_none=lambda: user)
    db = SimpleNamespace(execute=AsyncMock(return_value=result))
    send = AsyncMock(side_effect=RuntimeError("Amazon SES is not configured. Set AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and SES_FROM_EMAIL."))
    monkeypatch.setattr(account, "get_authenticated_user_id", lambda request, config: user.id)
    monkeypatch.setattr(VerificationEmailService, "send_verification_email", send)
    app = create_app(config=Config(), queue_adapter=SimpleNamespace())
    app.dependency_overrides[get_db] = lambda: db
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post("/account/verification-email", json={"url": "https://example.com/verify"})
    assert response.status_code == 503
    assert response.json()["detail"] == EMAIL_UNAVAILABLE_DETAIL
    assert "AWS_REGION" not in response.text


def test_dbapi_error_hide_parameters_omits_values():
    from sqlalchemy import create_engine, text
    from sqlalchemy.exc import DBAPIError

    engine = create_engine("sqlite://", hide_parameters=True)
    with engine.connect() as conn:
        with pytest.raises(DBAPIError) as caught:
            conn.execute(text("SELECT * FROM missing_table WHERE email = :e"), {"e": "owner@example.com"})
    assert "owner@example.com" not in str(caught.value)
    assert "[SQL parameters hidden due to hide_parameters=True]" in str(caught.value)


def test_app_engine_builder_sets_hide_parameters():
    from src.database import _build_engine

    engine = _build_engine("postgresql+asyncpg://user:pw@localhost:5432/x")
    assert engine.sync_engine.hide_parameters is True
