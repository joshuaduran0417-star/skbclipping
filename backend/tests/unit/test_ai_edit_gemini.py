from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from src.services import ai_edit_service as ai


def _config(*, google_api_key="", anthropic_api_key=""):
    return SimpleNamespace(
        google_api_key=google_api_key,
        anthropic_api_key=anthropic_api_key,
    )


def test_gemini_editing_requires_google_key(monkeypatch):
    monkeypatch.setenv("AI_EDIT_MODEL", "google-gla:gemini-flash-latest")
    monkeypatch.setattr(ai, "get_config", lambda: _config(google_api_key="test-key"))
    assert ai.ai_editing_configured()

    monkeypatch.setattr(
        ai,
        "get_config",
        lambda: _config(anthropic_api_key="anthropic-key"),
    )
    assert not ai.ai_editing_configured()


async def test_gemini_edit_uses_selected_model_and_google_key(monkeypatch):
    monkeypatch.setenv("AI_EDIT_MODEL", "google-gla:gemini-flash-latest")
    monkeypatch.setattr(ai, "get_config", lambda: _config(google_api_key="test-key"))
    expected = ai.EditPlan.model_validate({"summary": "Done.", "operations": []})
    run = AsyncMock(return_value=SimpleNamespace(output=expected))
    agent_factory = Mock(return_value=SimpleNamespace(run=run))
    monkeypatch.setattr(ai, "_build_google_edit_agent", agent_factory)

    result = await ai.plan_edit("Tighten the clip")

    assert result == expected
    agent_factory.assert_called_once_with("gemini-flash-latest", "test-key")
    run.assert_awaited_once_with("Tighten the clip")


async def test_gemini_missing_key_does_not_fall_back_to_anthropic(monkeypatch):
    monkeypatch.setenv("AI_EDIT_MODEL", "google-gla:gemini-flash-latest")
    monkeypatch.setattr(
        ai,
        "get_config",
        lambda: _config(anthropic_api_key="anthropic-key"),
    )
    agent_factory = Mock()
    monkeypatch.setattr(ai, "_build_google_edit_agent", agent_factory)

    with pytest.raises(ai.AIEditError, match="configure GOOGLE_API_KEY"):
        await ai.plan_edit("Tighten the clip")

    agent_factory.assert_not_called()
