"""Long-running live capture worker; video analysis runs on the normal task queue."""

from __future__ import annotations

import asyncio
import logging
import signal
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

from ..config import get_config
from ..database import AsyncSessionLocal
from ..media.common import VALID_OUTPUT_FORMATS
from ..live_capture import (
    LiveCaptureError,
    build_capture_command,
    resolve_live_inputs,
    segment_path,
)
from ..observability import set_trace_id, set_user_id
from ..repositories.generation_allowance_guard import generation_allowance_guard
from ..repositories.live_session_repository import LiveSessionRepository
from ..repositories.task_repository import TaskRepository
from ..services.billing_service import BillingLimitExceeded, BillingService
from ..services.task_service import TaskService
from ..workers.job_queue import JobQueue

logger = logging.getLogger(__name__)

MAX_LIVE_SESSION_SECONDS = 12 * 60 * 60
MIN_LIVE_SEGMENT_SECONDS = 30
MAX_CAPTURE_RESTARTS = 5
POLL_SECONDS = 2
HEARTBEAT_SECONDS = 30
LIVE_JOB_TIMEOUT_SECONDS = 24 * 60 * 60
TIMEOUT_MARGIN_SECONDS = 120
UNEXPECTED_ERROR = "Live capture stopped because of an unexpected recording error."
MAX_TIME_ERROR = "This live reached the maximum recording time of 12 hours."


def _duration_seconds(path: Path) -> int:
    result = subprocess.run(
        [
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=nw=1:nk=1", str(path),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    try:
        duration = float(result.stdout.strip())
    except ValueError as exc:
        raise RuntimeError("The live recording segment has no valid duration.") from exc
    if not 0 < duration <= 1830:
        raise RuntimeError("The live recording segment duration is outside the allowed range.")
    return round(duration)


async def _is_stop_requested(session_id: str) -> bool:
    async with AsyncSessionLocal() as db:
        return await LiveSessionRepository().should_stop(db, session_id)


async def _enqueue_segment(
    session: dict,
    index: int,
    path: Path,
    duration: int,
    caption_template: str = "default",
    hook_style: str = "clean",
    output_format: str = "vertical",
) -> None:
    session_output_format = session.get("output_format")
    if (
        isinstance(session_output_format, str)
        and session_output_format in VALID_OUTPUT_FORMATS
    ):
        output_format = session_output_format
    if output_format not in VALID_OUTPUT_FORMATS:
        output_format = "vertical"
    config = get_config()
    session_id = session["id"]
    repository = LiveSessionRepository()
    async with AsyncSessionLocal() as db:
        segment = await repository.create_segment(db, session_id, index, duration)
        url = f"upload://{path.name}"
        task_service = TaskService(db, config)
        user_id = session["user_id"]
        try:
            billing_service = BillingService(db, config)
            billing = await billing_service.get_usage_summary(user_id)
            async with generation_allowance_guard(
                db, user_id, enabled=billing.get("monetization_enabled", False)
            ):
                await billing_service.assert_can_create_task(user_id, duration)
                task_id = await task_service.create_task_with_source(
                    user_id=user_id,
                    url=url,
                    title=f"{session.get('source_title') or 'Live stream'} · {index + 1}",
                    caption_template=caption_template,
                    processing_mode=config.default_processing_mode,
                    source_duration_seconds=duration,
                )
                processing_job_id = f"{task_id}:live:{segment['id']}"
                await TaskRepository.save_source_metadata(db, task_id, {
                    "live_session_id": session_id,
                    "live_segment_id": segment["id"],
                    "live_segment_index": index,
                    "url": url,
                    "source_type": "video_url",
                    "clip_length": session["clip_length"],
                    "output_format": output_format,
                    "caption_template": caption_template,
                    "subtitle_language": session.get("subtitle_language", "auto"),
                    "hook_style": hook_style,
                    "processing_job_id": processing_job_id,
                })
                await repository.update_segment(
                    db, segment["id"], task_id=task_id, status="queued"
                )
        except Exception as exc:
            await repository.update_segment(
                db, segment["id"], status="error", error=str(exc)[:500]
            )
            raise

    try:
        await JobQueue.enqueue_processing_job(
            "process_video_task",
            config.default_processing_mode,
            task_id,
            url,
            "video_url",
            user_id,
            None,
            None,
            None,
            caption_template,
            config.default_processing_mode,
            output_format,
            True,
            None,
            session["clip_length"],
            max_clips=session["clips_per_interval"],
            live_segment_id=segment["id"],
            hook_style=hook_style,
            _job_id=processing_job_id,
        )
    except Exception:
        async with AsyncSessionLocal() as db:
            await TaskRepository.update_task_status(
                db,
                task_id,
                "error",
                progress_message="Unable to queue live clip processing. Please retry this generation.",
                expected_statuses=["queued"],
            )
            await repository.update_segment(
                db,
                segment["id"],
                status="error",
                error="The clip processing worker could not be started.",
            )
        raise


async def _handle_ready_segments(
    session: dict,
    *,
    next_index: int,
    process_exited: bool = False,
    caption_template: str = "default",
    hook_style: str = "clean",
    output_format: str = "vertical",
) -> int:
    config = get_config()
    session_id = session["id"]
    repository = LiveSessionRepository()
    while True:
        path = segment_path(config, session_id, next_index)
        next_path = segment_path(config, session_id, next_index + 1)
        if not path.is_file() or (not process_exited and not next_path.is_file()):
            break
        try:
            duration = await asyncio.to_thread(_duration_seconds, path)
        except Exception as exc:
            logger.warning(
                "Could not process live capture segment session=%s segment=%s (%s)",
                session_id,
                next_index,
                type(exc).__name__,
            )
            try:
                async with AsyncSessionLocal() as db:
                    segment = await repository.create_segment(
                        db, session_id, next_index, MIN_LIVE_SEGMENT_SECONDS
                    )
                    await repository.update_segment(
                        db, segment["id"], status="error",
                        error="This part of the live could not be processed.",
                    )
            except Exception:
                logger.exception("Could not save failed live segment session=%s segment=%s", session_id, next_index)
                raise
            next_index += 1
            continue

        if duration < MIN_LIVE_SEGMENT_SECONDS:
            path.unlink(missing_ok=True)
            next_index += 1
            continue

        async with AsyncSessionLocal() as db:
            await repository.add_captured_seconds(db, session_id, duration)
        try:
            billing_seconds = min(duration, session["interval_seconds"])
            await _enqueue_segment(
                session,
                next_index,
                path,
                billing_seconds,
                caption_template,
                hook_style,
                output_format,
            )
        except BillingLimitExceeded as exc:
            async with AsyncSessionLocal() as db:
                await repository.finish(
                    db,
                    session_id,
                    status="error",
                    error=exc.summary.get("reason") or "Your plan limit was reached during the live.",
                )
            return next_index + 1
        except Exception:
            logger.exception(
                "Could not enqueue live segment session=%s segment=%s",
                session_id,
                next_index,
            )
        next_index += 1
    return next_index


async def _stop_process(process: asyncio.subprocess.Process) -> int:
    if process.returncode is not None:
        return process.returncode
    try:
        process.send_signal(signal.SIGINT)
        return await asyncio.wait_for(process.wait(), timeout=20)
    except TimeoutError:
        process.kill()
        return await process.wait()


async def _finish_safely(
    repository, session_id: str, *, status: str, error: str | None = None
) -> bool:
    try:
        async with AsyncSessionLocal() as db:
            await repository.finish(db, session_id, status=status, error=error)
    except Exception:
        logger.exception("Could not close live session %s as %s", session_id, status)
        return False
    return True


async def _touch_safely(repository, session_id: str) -> None:
    try:
        async with AsyncSessionLocal() as db:
            await repository.touch(db, session_id)
    except Exception as exc:
        logger.warning(
            "Live heartbeat failed session=%s (%s)", session_id, type(exc).__name__
        )


def _is_timeout_cancel(job_started: float, deadline: float) -> bool:
    return (
        time.time() > deadline
        or time.monotonic() - job_started >= LIVE_JOB_TIMEOUT_SECONDS - TIMEOUT_MARGIN_SECONDS
    )


async def capture_live_session(
    ctx: dict,
    session_id: str,
    caption_template: str = "default",
    hook_style: str = "clean",
    output_format: str = "vertical",
) -> dict:
    """Record a supported public live URL into intervals and queue each interval."""
    job_started = time.monotonic()
    set_trace_id(f"live-{session_id}")
    repository = LiveSessionRepository()
    try:
        async with AsyncSessionLocal() as db:
            session = await repository.get(db, session_id)
            if session is None:
                return {"session_id": session_id, "status": "missing"}
            set_user_id(session["user_id"])
            if session["status"] in {"completed", "error", "cancelled"}:
                return {"session_id": session_id, "status": session["status"]}
            if await repository.should_stop(db, session_id):
                final_status = "completed" if session["status"] == "stopping" else "cancelled"
                await repository.finish(db, session_id, status=final_status)
                return {"session_id": session_id, "status": final_status}
    except Exception:
        logger.exception("Live capture could not read its session session=%s", session_id)
        await _finish_safely(
            repository, session_id, status="error", error=UNEXPECTED_ERROR
        )
        return {"session_id": session_id, "status": "error"}

    try:
        inputs, title, source_video_id = await asyncio.to_thread(
            resolve_live_inputs, session["source_url"]
        )
        async with AsyncSessionLocal() as db:
            if not await repository.start_capture(db, session_id, title):
                return {"session_id": session_id, "status": "stopping"}
            if source_video_id:
                await repository.set_source_video_id(
                    db, session_id, source_video_id
                )
            session = await repository.get(db, session_id)
            existing_segments = await repository.list_segments(db, session_id)
    except Exception as exc:
        logger.warning(
            "Live source could not be started session=%s (%s)",
            session_id,
            type(exc).__name__,
        )
        await _finish_safely(
            repository,
            session_id,
            status="error",
            error=str(exc)[:500] if isinstance(exc, LiveCaptureError)
            else "Couldn't connect to this live stream. Check that it is public and still live.",
        )
        return {"session_id": session_id, "status": "error"}

    next_index = max((item["segment_index"] for item in existing_segments), default=-1) + 1
    restart_count = 0
    try:
        started_at = datetime.fromisoformat(session["started_at"])
        if started_at.tzinfo is None:
            started_at = started_at.replace(tzinfo=timezone.utc)
        deadline = started_at.timestamp() + MAX_LIVE_SESSION_SECONDS
    except (TypeError, ValueError):
        deadline = time.time() + MAX_LIVE_SESSION_SECONDS
    status = "completed"
    error = None
    process = None
    last_heartbeat = time.monotonic()

    try:
        config = get_config()
        output_pattern = str(segment_path(config, session_id, 0).with_name(
            f"live-{session_id}-%06d.mp4"
        ))
        while True:
            if await _is_stop_requested(session_id):
                break
            if time.time() > deadline:
                status = "error"
                error = MAX_TIME_ERROR
                break

            command = build_capture_command(
                inputs,
                output_pattern,
                session["interval_seconds"],
                start_number=next_index,
            )
            process = await asyncio.create_subprocess_exec(
                *command,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
            while process.returncode is None:
                if time.monotonic() - last_heartbeat >= HEARTBEAT_SECONDS:
                    await _touch_safely(repository, session_id)
                    last_heartbeat = time.monotonic()
                next_index = await _handle_ready_segments(
                    session,
                    next_index=next_index,
                    caption_template=caption_template,
                    hook_style=hook_style,
                    output_format=output_format,
                )
                if await _is_stop_requested(session_id):
                    async with AsyncSessionLocal() as db:
                        current_session = await repository.get(db, session_id)
                    if current_session and current_session["status"] == "error":
                        status = "error"
                        error = current_session.get("error_message")
                    await _stop_process(process)
                    break
                if time.time() > deadline:
                    status = "error"
                    error = MAX_TIME_ERROR
                    await _stop_process(process)
                    break
                try:
                    await asyncio.wait_for(process.wait(), timeout=POLL_SECONDS)
                except TimeoutError:
                    continue

            process_code = await process.wait()
            next_index = await _handle_ready_segments(
                session,
                next_index=next_index,
                process_exited=True,
                caption_template=caption_template,
                hook_style=hook_style,
                output_format=output_format,
            )
            if status == "error" or await _is_stop_requested(session_id):
                break
            if process_code == 0:
                break
            restart_count += 1
            if restart_count > MAX_CAPTURE_RESTARTS:
                status = "error"
                error = "The live connection was lost and could not be restored."
                break
            await asyncio.sleep(min(2 ** restart_count, 30))
            try:
                inputs, _title, _source_video_id = await asyncio.to_thread(
                    resolve_live_inputs, session["source_url"]
                )
            except Exception:
                status = "error"
                error = "The live connection was lost and could not be restored."
                break
    except asyncio.CancelledError:
        if _is_timeout_cancel(job_started, deadline):
            status = "error"
            error = MAX_TIME_ERROR
        else:
            status = "stopping"
        raise
    except Exception:
        logger.exception("Live capture failed session=%s", session_id)
        status = "error"
        error = UNEXPECTED_ERROR
    finally:
        if process is not None and process.returncode is None:
            try:
                await _stop_process(process)
            except Exception:
                logger.exception("Could not stop live capture process session=%s", session_id)
        if status != "stopping":
            await asyncio.shield(
                _finish_safely(repository, session_id, status=status, error=error)
            )

    return {"session_id": session_id, "status": status, "segments": next_index}
