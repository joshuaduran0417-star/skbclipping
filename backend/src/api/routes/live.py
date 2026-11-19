"""Authenticated live capture session endpoints."""

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from ...auth_headers import resolve_authenticated_user_id
from ...config import get_config
from ...database import get_db
from ...live_capture import LiveCaptureError, identify_live_source
from ...repositories.live_session_repository import LiveSessionRepository
from ...repositories.generation_allowance_guard import generation_allowance_guard
from ...services.billing_service import BillingLimitExceeded, BillingService
from ...services.task_service import TaskService
from ...caption_templates import get_template_names
from ...workers.job_queue import JobQueue

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/live/sessions", tags=["live"])
repository = LiveSessionRepository()


class StartLiveSessionRequest(BaseModel):
    source_url: str = Field(min_length=8, max_length=2048)
    interval_seconds: Literal[300, 600, 900, 1800] = 300
    clips_per_interval: int = Field(default=2, ge=1, le=5)
    clip_length: Literal["auto", "short", "medium", "long"] = "auto"
    output_format: Literal[
        "vertical",
        "vertical_fit",
        "vertical_pan",
        "vertical_split",
        "original",
    ] = "vertical"
    caption_template: str = "default"
    subtitle_language: Literal[
        "auto", "en", "es", "pt", "fr", "de", "it", "ar", "ja", "ko",
        "zh", "hi", "id", "ru", "tr",
    ] = "auto"
    hook_style: Literal["clean", "highlight", "boxed", "outlined"] = "clean"

    @field_validator("output_format", mode="before")
    @classmethod
    def _legacy_gaming_is_vertical(cls, value: object) -> object:
        return "vertical" if value == "gaming" else value


def _billing_error(exc: BillingLimitExceeded) -> HTTPException:
    return HTTPException(
        status_code=402,
        detail={
            "code": "SUBSCRIPTION_REQUIRED",
            "message": exc.summary.get("reason") or "Your plan limit has been reached.",
            "billing": exc.summary,
        },
    )


@router.post("")
async def start_live_session(
    payload: StartLiveSessionRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user_id = await resolve_authenticated_user_id(request, db, get_config())
    try:
        source_type, _source_id = identify_live_source(payload.source_url)
    except LiveCaptureError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    if payload.caption_template not in get_template_names():
        raise HTTPException(status_code=422, detail="Unsupported caption template.")

    try:
        billing_service = BillingService(db)
        billing = await billing_service.get_usage_summary(user_id)
        async with generation_allowance_guard(
            db, user_id, enabled=billing.get("monetization_enabled", False)
        ):
            await billing_service.assert_can_create_task(user_id)
            session = await repository.create(
                db,
                user_id=user_id,
                url=payload.source_url.strip(),
                source_type=source_type,
                interval_seconds=payload.interval_seconds,
                clips_per_interval=payload.clips_per_interval,
                clip_length=payload.clip_length,
                output_format=payload.output_format,
                subtitle_language=payload.subtitle_language,
            )
    except BillingLimitExceeded as exc:
        raise _billing_error(exc) from None
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="You already have a live capture session in progress.",
        ) from None

    try:
        job_id = await JobQueue.enqueue_job(
            "capture_live_session",
            session["id"],
            payload.caption_template,
            payload.hook_style,
            payload.output_format,
            _queue_name="supoclip_live",
            _job_id=f"live:{session['id']}",
        )
        await repository.set_worker_job(db, session["id"], job_id)
    except Exception:
        logger.exception("Could not enqueue Live capture session %s", session["id"])
        await repository.finish(
            db,
            session["id"],
            status="error",
            error="The live capture worker could not be started. Please try again.",
        )
        raise HTTPException(
            status_code=503,
            detail="The live capture worker is unavailable. Please try again shortly.",
        ) from None
    return await repository.get(db, session["id"], user_id)


@router.get("")
async def list_live_sessions(request: Request, db: AsyncSession = Depends(get_db)):
    user_id = await resolve_authenticated_user_id(request, db, get_config())
    sessions = await repository.list_for_user(db, user_id)
    return {"sessions": sessions}


@router.get("/{session_id}")
async def get_live_session(
    session_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user_id = await resolve_authenticated_user_id(request, db, get_config())
    session = await repository.get(db, session_id, user_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Live session not found")

    segments = await repository.list_segments(db, session_id)
    task_ids = list(dict.fromkeys(
        segment["task_id"] for segment in segments if segment.get("task_id")
    ))
    tasks = await repository.get_tasks_with_clips(db, task_ids)
    task_service = TaskService(db)
    for task_id, task in tasks.items():
        if task_service.is_stale_task_candidate(task):
            reconciled = await task_service.get_task_with_clips(task_id)
            if reconciled:
                task["status"] = reconciled["status"]
                task["progress_message"] = reconciled.get("progress_message")
    for segment in segments:
        task_id = segment.get("task_id")
        task = tasks.get(task_id) if task_id else None
        if task:
            task_status = task.get("status")
            segment_status = (
                "completed"
                if task_status == "completed"
                else "error"
                if task_status in {"error", "failed", "cancelled", "canceled"}
                else None
            )
            error = (
                task.get("progress_message") or segment.get("error_message")
                if segment_status == "error"
                else None
            )
            if segment_status and (
                segment.get("status") != segment_status
                or segment.get("error_message") != error
            ):
                await repository.update_segment(
                    db,
                    segment["id"],
                    status=segment_status,
                    error=error,
                )
                segment["status"] = segment_status
                segment["error_message"] = error
        segment["task"] = task
    return {**session, "segments": segments}


@router.post("/{session_id}/stop")
async def stop_live_session(
    session_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user_id = await resolve_authenticated_user_id(request, db, get_config())
    session = await repository.get(db, session_id, user_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Live session not found")
    if session["status"] in {"completed", "error", "cancelled"}:
        return session
    stopped = await repository.request_stop(db, session_id, user_id)
    return stopped or session
