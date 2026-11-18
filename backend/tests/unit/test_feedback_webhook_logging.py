import logging
from types import SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException

from src.api.routes import feedback
from src.api.routes.feedback import FeedbackRequest, submit_feedback


async def test_discord_failure_log_does_not_contain_webhook_token(monkeypatch, caplog):
    monkeypatch.setattr(
        "src.api.routes.feedback.get_config",
        lambda: SimpleNamespace(
            discord_feedback_webhook_url="https://discord.com/api/webhooks/123/TOKENABC",
            discord_sales_webhook_url=None,
        ),
    )
    monkeypatch.setattr(
        "src.api.routes.feedback.get_authenticated_user_id",
        lambda *a, **k: "user-1",
    )
    real = httpx.AsyncClient

    def factory(*_args, **_kwargs):
        return real(
            transport=httpx.MockTransport(
                lambda req: httpx.Response(404, request=req)
            )
        )

    monkeypatch.setattr("src.api.routes.feedback.httpx.AsyncClient", factory)

    with caplog.at_level(logging.ERROR):
        with pytest.raises(HTTPException) as excinfo:
            await submit_feedback(
                FeedbackRequest(category="bug", message="hi"),
                request=SimpleNamespace(),
            )

    assert excinfo.value.status_code == 500
    assert "TOKENABC" not in caplog.text
    assert any("Discord webhook failed" in r.getMessage() for r in caplog.records)
