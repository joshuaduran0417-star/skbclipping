import asyncio
import traceback
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from pydantic_ai.exceptions import ModelAPIError, ModelHTTPError, UnexpectedModelBehavior

from src import ai


@pytest.fixture
def retry_sleep(monkeypatch):
    sleep = AsyncMock()
    monkeypatch.setattr(ai.asyncio, "sleep", sleep)
    monkeypatch.setattr(ai.random, "uniform", lambda *_: 0)
    return sleep


@pytest.fixture(autouse=True)
def isolate_primary_quota_blocks():
    original = ai._primary_blocked_until.copy()
    ai._primary_blocked_until.clear()
    yield
    ai._primary_blocked_until.clear()
    ai._primary_blocked_until.update(original)


def daily_quota_body(
    retry_delay="41574s",
    quota_id="GenerateRequestsPerDayPerProjectPerModel-FreeTier",
):
    details = [
        {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            "violations": [
                {
                    "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                    "quotaId": quota_id,
                    "quotaDimensions": {"location": "global", "model": "gemini-3-flash"},
                    "quotaValue": "20",
                }
            ],
        }
    ]
    if retry_delay is not None:
        details.append(
            {
                "@type": "type.googleapis.com/google.rpc.RetryInfo",
                "retryDelay": retry_delay,
            }
        )
    return {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "details": details}}


async def test_analysis_recovers_from_gemini_overload_without_changing_prompt(
    monkeypatch, retry_sleep
):
    transcript = "[00:00 - 00:30] A useful standalone explanation of a common mistake."
    analysis = ai.TranscriptAnalysis(
        most_relevant_segments=[ai.TranscriptSegment(
            start_time="00:00",
            end_time="00:30",
            text="A useful standalone explanation of a common mistake.",
        )],
        summary="A common mistake.",
        key_topics=["mistakes"],
    )
    agent = SimpleNamespace(run=AsyncMock(side_effect=[
        ModelHTTPError(503, "gemini-test", {"message": "High demand"}),
        SimpleNamespace(output=analysis),
    ]))
    monkeypatch.setattr(ai, "get_transcript_agent", lambda clip_length="auto": agent)

    result = await ai.get_most_relevant_parts_by_transcript(transcript)

    assert len(result.most_relevant_segments) == 1
    assert agent.run.await_count == 2
    assert agent.run.await_args_list[0] == agent.run.await_args_list[1]
    retry_sleep.assert_awaited_once_with(5)


async def test_analysis_recovers_after_extended_transient_outage(retry_sleep):
    agent = SimpleNamespace(run=AsyncMock(side_effect=[
        ModelHTTPError(503, "gemini-test"),
        ModelHTTPError(503, "gemini-test"),
        ModelHTTPError(503, "gemini-test"),
        ModelHTTPError(503, "gemini-test"),
        "result",
    ]))

    assert await ai._run_transcript_analysis(agent, "prompt") == "result"
    assert agent.run.await_count == 5
    assert [call.args[0] for call in retry_sleep.await_args_list] == [5, 10, 20, 40]


async def test_analysis_fails_over_after_primary_transient_retries(retry_sleep):
    primary = SimpleNamespace(run=AsyncMock(side_effect=[
        ModelHTTPError(503, "gemini-test"),
        ModelHTTPError(503, "gemini-test"),
        ModelHTTPError(503, "gemini-test"),
        ModelHTTPError(503, "gemini-test"),
        ModelHTTPError(503, "gemini-test"),
    ]))
    fallback = SimpleNamespace(run=AsyncMock(return_value="fallback result"))
    fallback_factory = Mock(return_value=fallback)

    result = await ai._run_transcript_analysis(
        primary,
        "prompt",
        fallback_agent_factory=fallback_factory,
    )

    assert result == "fallback result"
    assert primary.run.await_count == 5
    fallback_factory.assert_called_once_with()
    fallback.run.assert_awaited_once_with("prompt")
    assert [call.args[0] for call in retry_sleep.await_args_list] == [5, 10, 20, 40]


async def test_analysis_does_not_fail_over_for_permanent_primary_error(retry_sleep):
    primary_error = ModelHTTPError(403, "gemini-test")
    primary = SimpleNamespace(run=AsyncMock(side_effect=primary_error))
    fallback_factory = Mock()

    with pytest.raises(ModelHTTPError) as caught:
        await ai._run_transcript_analysis(
            primary,
            "prompt",
            fallback_agent_factory=fallback_factory,
        )

    assert caught.value is primary_error
    fallback_factory.assert_not_called()
    retry_sleep.assert_not_awaited()


async def test_analysis_reports_unavailable_fallback_without_leaking_provider_body(
    retry_sleep, caplog
):
    primary = SimpleNamespace(
        run=AsyncMock(side_effect=ModelHTTPError(503, "gemini-test"))
    )
    fallback_factory = Mock(
        side_effect=RuntimeError("OPENROUTER_API_KEY is not configured")
    )

    with pytest.raises(RuntimeError, match="configured backup are unavailable") as caught:
        await ai._run_transcript_analysis(
            primary,
            "prompt",
            fallback_agent_factory=fallback_factory,
        )

    assert "Configured AI analysis fallback could not start (RuntimeError)" in caplog.text
    assert "OPENROUTER_API_KEY is not configured" not in caplog.text
    assert "sensitive transcript" not in str(caught.value)
    assert primary.run.await_count == 5
    fallback_factory.assert_called_once_with()


async def test_exhausted_overload_is_bounded_and_has_safe_error(monkeypatch, retry_sleep, caplog):
    error = ModelHTTPError(503, "gemini-test", {"message": "sensitive transcript"})
    agent = SimpleNamespace(run=AsyncMock(side_effect=error))
    monkeypatch.setattr(ai, "get_transcript_agent", lambda clip_length="auto": agent)
    monkeypatch.setattr(
        ai,
        "get_config",
        lambda: SimpleNamespace(
            ai_analysis_fallback_llm=None,
            llm="google-gla:gemini-test",
            max_clips=10,
        ),
    )

    with pytest.raises(RuntimeError, match="temporarily unavailable") as caught:
        await ai.get_most_relevant_parts_by_transcript("transcript")

    assert agent.run.await_count == 5
    assert [call.args[0] for call in retry_sleep.await_args_list] == [5, 10, 20, 40]
    assert "sensitive transcript" not in str(caught.value)
    assert "sensitive transcript" not in caplog.text
    assert "sensitive transcript" not in "".join(traceback.format_exception(caught.value))


async def test_daily_quota_fails_over_without_sleep(monkeypatch, retry_sleep, caplog):
    model_name = "google-gla:gemini-3-flash-preview"
    monkeypatch.setattr(ai, "get_config", lambda: SimpleNamespace(llm="configured-default"))
    body = daily_quota_body()
    body["privateTranscript"] = "sensitive transcript"
    primary = SimpleNamespace(
        run=AsyncMock(side_effect=ModelHTTPError(429, model_name, body))
    )
    primary.model = model_name
    fallback = SimpleNamespace(run=AsyncMock(return_value="fallback result"))
    fallback_factory = Mock(return_value=fallback)

    result = await ai._run_transcript_analysis(
        primary,
        "prompt",
        fallback_agent_factory=fallback_factory,
    )

    assert result == "fallback result"
    primary.run.assert_awaited_once_with("prompt")
    fallback.run.assert_awaited_once_with("prompt")
    fallback_factory.assert_called_once_with()
    retry_sleep.assert_not_awaited()
    assert model_name in ai._primary_blocked_until
    assert "configured-default" not in ai._primary_blocked_until
    assert "quotaId=GenerateRequestsPerDayPerProjectPerModel-FreeTier" in caplog.text
    assert "retryDelay=41574s" in caplog.text
    assert "sensitive transcript" not in caplog.text


async def test_blocked_primary_skips_to_fallback(monkeypatch, retry_sleep):
    model_name = "google-gla:gemini-3-flash-preview"
    monkeypatch.setattr(ai, "get_config", lambda: SimpleNamespace(llm=model_name))
    monkeypatch.setattr(ai.time, "monotonic", lambda: 100.0)
    ai._primary_blocked_until[model_name] = 200.0
    primary = SimpleNamespace(run=AsyncMock(return_value="primary result"))
    fallback = SimpleNamespace(run=AsyncMock(return_value="fallback result"))
    fallback_factory = Mock(return_value=fallback)

    result = await ai._run_transcript_analysis(
        primary,
        "prompt",
        fallback_agent_factory=fallback_factory,
    )

    assert result == "fallback result"
    primary.run.assert_not_awaited()
    fallback.run.assert_awaited_once_with("prompt")
    retry_sleep.assert_not_awaited()


@pytest.mark.parametrize(
    ("retry_delay", "expected_seconds"),
    [
        ("50000s", 12 * 60 * 60),
        ("41574s", 41574),
        ("invalid", 12 * 60 * 60),
        (None, 12 * 60 * 60),
    ],
)
async def test_primary_block_expiry_and_cap(
    monkeypatch, retry_sleep, retry_delay, expected_seconds
):
    model_name = "google-gla:gemini-3-flash-preview"
    monkeypatch.setattr(ai, "get_config", lambda: SimpleNamespace(llm=model_name))
    monkeypatch.setattr(ai.time, "monotonic", lambda: 100.0)
    primary = SimpleNamespace(
        run=AsyncMock(
            side_effect=ModelHTTPError(429, model_name, daily_quota_body(retry_delay))
        )
    )
    fallback = SimpleNamespace(run=AsyncMock(return_value="fallback result"))

    await ai._run_transcript_analysis(
        primary,
        "prompt",
        fallback_agent_factory=Mock(return_value=fallback),
    )

    assert ai._primary_blocked_until[model_name] == 100.0 + expected_seconds

    ai._primary_blocked_until[model_name] = 99.0
    recovered_primary = SimpleNamespace(run=AsyncMock(return_value="primary result"))
    fallback_factory = Mock()
    result = await ai._run_transcript_analysis(
        recovered_primary,
        "prompt",
        fallback_agent_factory=fallback_factory,
    )
    assert result == "primary result"
    recovered_primary.run.assert_awaited_once_with("prompt")
    fallback_factory.assert_not_called()
    retry_sleep.assert_not_awaited()


@pytest.mark.parametrize("fallback_mode", ["daily_quota", "missing", "cannot_start"])
async def test_quota_exhaustion_raises_safe_error(
    monkeypatch, retry_sleep, caplog, fallback_mode
):
    model_name = "google-gla:gemini-3-flash-preview"
    monkeypatch.setattr(ai, "get_config", lambda: SimpleNamespace(llm=model_name))
    body = daily_quota_body()
    body["privateTranscript"] = "sensitive transcript"
    primary = SimpleNamespace(
        run=AsyncMock(side_effect=ModelHTTPError(429, model_name, body))
    )
    if fallback_mode == "daily_quota":
        fallback = SimpleNamespace(
            run=AsyncMock(side_effect=ModelHTTPError(429, "backup", body))
        )
        fallback_factory = Mock(return_value=fallback)
    elif fallback_mode == "cannot_start":
        fallback_factory = Mock(side_effect=RuntimeError("OPENAI_API_KEY missing"))
    else:
        fallback_factory = None

    with pytest.raises(ai.AIQuotaExhausted) as caught:
        await ai._run_transcript_analysis(
            primary,
            "prompt",
            fallback_agent_factory=fallback_factory,
        )

    assert str(caught.value) == ai.AI_QUOTA_EXHAUSTED_MESSAGE
    assert "sensitive transcript" not in str(caught.value)
    assert "sensitive transcript" not in caplog.text
    assert "OPENAI_API_KEY" not in caplog.text
    retry_sleep.assert_not_awaited()


@pytest.mark.parametrize(
    "body",
    [
        daily_quota_body(quota_id="GenerateRequestsPerMinutePerProjectPerModel-FreeTier"),
        {"error": {"details": "unrecognized"}},
    ],
)
async def test_minute_quota_and_unknown_errors_keep_retry_behavior(body, retry_sleep):
    primary = SimpleNamespace(run=AsyncMock(side_effect=[
        ModelHTTPError(429, "configured-model", body),
        "result",
    ]))

    assert await ai._run_transcript_analysis(primary, "prompt") == "result"
    assert primary.run.await_count == 2
    retry_sleep.assert_awaited_once_with(5)


async def test_quota_exhaustion_passes_through_transcript_wrapper(monkeypatch):
    error = ai.AIQuotaExhausted()
    monkeypatch.setattr(
        ai,
        "get_config",
        lambda: SimpleNamespace(
            llm="google-gla:gemini-3-flash-preview",
            max_clips=10,
            ai_analysis_fallback_llm=None,
        ),
    )
    monkeypatch.setattr(
        ai,
        "get_transcript_agent",
        lambda _clip_length="auto": SimpleNamespace(run=AsyncMock(side_effect=error)),
    )

    with pytest.raises(ai.AIQuotaExhausted) as caught:
        await ai.get_most_relevant_parts_by_transcript("transcript")
    assert caught.value is error


@pytest.mark.parametrize("status", [408, 429, 500, 502, 503, 504, 529])
async def test_transient_http_statuses_recover(status, retry_sleep):
    agent = SimpleNamespace(run=AsyncMock(side_effect=[
        ModelHTTPError(status, "configured-model"), "result",
    ]))
    assert await ai._run_transcript_analysis(agent, "prompt") == "result"
    assert agent.run.await_count == 2


@pytest.mark.parametrize("error", [
    ModelHTTPError(400, "configured-model"),
    ModelHTTPError(401, "configured-model"),
    ModelHTTPError(403, "configured-model"),
    UnexpectedModelBehavior("Invalid output"),
    ValueError("Invalid configuration"),
    httpx.UnsupportedProtocol("Invalid endpoint scheme"),
    httpx.LocalProtocolError("Invalid request"),
])
async def test_permanent_or_output_failures_are_not_retried(error, retry_sleep):
    agent = SimpleNamespace(run=AsyncMock(side_effect=error))
    with pytest.raises(type(error)) as caught:
        await ai._run_transcript_analysis(agent, "prompt")
    assert caught.value is error
    agent.run.assert_awaited_once_with("prompt")
    retry_sleep.assert_not_awaited()


async def test_wrapped_transport_failure_recovers(retry_sleep):
    wrapped = ModelAPIError("configured-model", "Connection failed")
    wrapped.__cause__ = httpx.ReadTimeout("Read timed out")
    agent = SimpleNamespace(run=AsyncMock(side_effect=[wrapped, "result"]))
    assert await ai._run_transcript_analysis(agent, "prompt") == "result"
    assert agent.run.await_count == 2


async def test_cancellation_during_request_passes_through(retry_sleep):
    agent = SimpleNamespace(run=AsyncMock(side_effect=asyncio.CancelledError()))
    with pytest.raises(asyncio.CancelledError):
        await ai._run_transcript_analysis(agent, "prompt")
    assert agent.run.await_count == 1
    retry_sleep.assert_not_awaited()


async def test_cancellation_during_backoff_passes_through(retry_sleep):
    agent = SimpleNamespace(run=AsyncMock(side_effect=ModelHTTPError(503, "model")))
    retry_sleep.side_effect = asyncio.CancelledError()
    with pytest.raises(asyncio.CancelledError):
        await ai._run_transcript_analysis(agent, "prompt")
    assert agent.run.await_count == 1


async def test_entire_run_has_deadline(monkeypatch):
    monkeypatch.setattr(ai, "TRANSCRIPT_ANALYSIS_TIMEOUT_SECONDS", 0.01)
    cancelled = asyncio.Event()

    async def never_finishes(_prompt):
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.set()

    agent = SimpleNamespace(run=AsyncMock(side_effect=never_finishes))
    with pytest.raises(RuntimeError, match="took too long"):
        await ai._run_transcript_analysis(agent, "prompt")
    assert cancelled.is_set()
    assert agent.run.await_count == 1
