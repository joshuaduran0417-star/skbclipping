"""Gaming module project endpoints, entirely behind the ``gaming`` feature flag.

Every route authenticates with the frontend's signed session headers (API keys
are out of scope for v1) and answers 403 before parsing any body when the flag
is off for the caller's platform.
"""

import logging
import mimetypes
from pathlib import Path
from typing import Optional, Type
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, ValidationError, model_validator
from fastapi.responses import FileResponse, RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession

from ... import feature_flags
from ...auth_headers import get_authenticated_user_id
from ...config import get_config
from ...database import get_db
from ...gaming.layout import GamingLayoutConfig
from ...media.upload_ingest import local_upload_path
from ...media_storage import MediaStorage, STORAGE_ERRORS
from ...repositories.gaming_project_repository import GamingProjectRepository
from ...repositories.task_repository import TaskRepository
from ...repositories.upload_repository import get_stored_upload
from ...utils.async_helpers import run_in_thread
from ...workers.job_queue import JobQueue

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/gaming", tags=["gaming"])


class CreateGamingProjectRequest(BaseModel):
    task_id: Optional[str] = Field(default=None, max_length=36)
    live_session_id: Optional[str] = Field(default=None, max_length=32)

    @model_validator(mode="after")
    def _exactly_one_source(self):
        if (self.task_id is None) == (self.live_session_id is None):
            raise ValueError("Provide exactly one of task_id or live_session_id")
        return self


class UpdateGamingProjectRequest(BaseModel):
    config: Optional[GamingLayoutConfig] = None
    game_title: Optional[str] = Field(default=None, max_length=120)
    game_confidence: Optional[int] = Field(default=None, ge=0, le=100)

    @model_validator(mode="after")
    def _at_least_one_field(self):
        if not self.model_fields_set:
            raise ValueError("At least one field is required")
        if "config" in self.model_fields_set and self.config is None:
            raise ValueError("config cannot be null")
        return self


async def _require_gaming(db: AsyncSession, request: Request, user_id: str) -> None:
    if not await feature_flags.is_enabled(
        db,
        feature_flags.GAMING,
        platform=feature_flags.client_platform(request),
        user_id=user_id,
    ):
        raise HTTPException(status_code=403, detail="Gaming module is not available")


async def _read_body(request: Request) -> dict:
    try:
        payload = await request.json()
    except (ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=422, detail="Invalid JSON body") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=422, detail="Request body must be a JSON object")
    return payload


def _validate(model: Type[BaseModel], payload: dict) -> BaseModel:
    try:
        return model.model_validate(payload)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from None


@router.post("/projects", status_code=201)
async def create_gaming_project(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user_id = get_authenticated_user_id(request, get_config())
    await _require_gaming(db, request, user_id)
    body = _validate(CreateGamingProjectRequest, await _read_body(request))
    if not await GamingProjectRepository.source_exists(
        db,
        user_id,
        task_id=body.task_id,
        live_session_id=body.live_session_id,
    ):
        raise HTTPException(status_code=404, detail="Source not found")
    return await GamingProjectRepository.create(
        db,
        user_id=user_id,
        task_id=body.task_id,
        live_session_id=body.live_session_id,
    )


@router.get("/projects")
async def list_gaming_projects(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user_id = get_authenticated_user_id(request, get_config())
    await _require_gaming(db, request, user_id)
    projects = await GamingProjectRepository.list_for_user(db, user_id)
    return {"projects": projects}


@router.get("/projects/{project_id}")
async def get_gaming_project(
    project_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user_id = get_authenticated_user_id(request, get_config())
    await _require_gaming(db, request, user_id)
    project = await GamingProjectRepository.get(db, project_id, user_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Gaming project not found")
    return project


@router.post("/projects/{project_id}/detect", status_code=202)
async def detect_gaming_project_regions(
    project_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Queue facecam analysis for an owned upload; gameplay remains manual."""
    user_id = get_authenticated_user_id(request, get_config())
    await _require_gaming(db, request, user_id)
    project = await GamingProjectRepository.get(db, project_id, user_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Gaming project not found")
    if not project.get("task_id"):
        raise HTTPException(
            status_code=422, detail="Automatic detection requires an uploaded video"
        )

    task = await TaskRepository.get_task_by_id(db, project["task_id"])
    source_url = task.get("source_url") if task else None
    if (
        not task
        or task.get("user_id") != user_id
        or not isinstance(source_url, str)
        or not source_url.startswith("upload://")
    ):
        raise HTTPException(status_code=404, detail="Gaming source not found")

    claimed = await GamingProjectRepository.begin_detection(db, project_id, user_id)
    if claimed is None:
        current = await GamingProjectRepository.get(db, project_id, user_id)
        if current is None:
            raise HTTPException(status_code=404, detail="Gaming project not found")
        if current.get("status") == "detecting":
            return current
        raise HTTPException(status_code=409, detail="Could not start Gaming detection")

    queue_adapter = getattr(request.app.state, "queue_adapter", JobQueue)
    try:
        await queue_adapter.enqueue_job(
            "detect_gaming_regions",
            project_id,
            user_id,
            _job_id=f"gaming-detection:{project_id}:{uuid4().hex}",
        )
    except Exception as exc:
        logger.exception("Could not enqueue Gaming detection for project %s", project_id)
        await GamingProjectRepository.update_detection(
            db,
            project_id,
            user_id,
            status="error",
            detection={
                "schema_version": 1,
                "reason": "worker_unavailable",
                "review_required": True,
            },
        )
        raise HTTPException(
            status_code=503,
            detail="Gaming detection is temporarily unavailable",
        ) from exc
    return claimed


@router.get("/projects/{project_id}/media")
async def get_gaming_project_media(
    project_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """Stream an owned uploaded source for the in-app video preview."""
    user_id = get_authenticated_user_id(request, get_config())
    await _require_gaming(db, request, user_id)
    project = await GamingProjectRepository.get(db, project_id, user_id)
    if project is None or not project.get("task_id"):
        raise HTTPException(status_code=404, detail="Gaming source not found")

    task = await TaskRepository.get_task_by_id(db, project["task_id"])
    source_url = task.get("source_url") if task else None
    if (
        not task
        or task.get("user_id") != user_id
        or not isinstance(source_url, str)
        or not source_url.startswith("upload://")
    ):
        raise HTTPException(status_code=404, detail="Gaming source not found")

    storage = MediaStorage()
    try:
        if source_url.startswith("upload://s3/"):
            reference = await run_in_thread(
                storage.validate_source, source_url, user_id
            )
        else:
            upload = await get_stored_upload(db, source_url)
            if upload is None or upload.user_id != user_id:
                raise HTTPException(status_code=404, detail="Gaming source not found")
            reference = upload.storage_reference

        if reference:
            if not source_url.startswith("upload://s3/"):
                storage.parse(reference)
            filename = Path(source_url.removeprefix("upload://")).name or "gameplay.mp4"
            url = await run_in_thread(storage.signed_url, reference, filename)
            await db.close()
            return RedirectResponse(
                url, status_code=307, headers={"Cache-Control": "private, no-store"}
            )

        path = local_upload_path(source_url)
        if not path.is_file():
            raise HTTPException(status_code=404, detail="Gaming source not found")
        return FileResponse(
            path,
            media_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream",
            headers={"Cache-Control": "private, no-store"},
        )
    except HTTPException:
        raise
    except ValueError:
        raise HTTPException(status_code=404, detail="Gaming source not found") from None
    except STORAGE_ERRORS as exc:
        logger.error("Gaming source storage is unavailable: %s", exc)
        raise HTTPException(
            status_code=503, detail="Gaming source is temporarily unavailable"
        ) from None


@router.patch("/projects/{project_id}")
async def update_gaming_project(
    project_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user_id = get_authenticated_user_id(request, get_config())
    await _require_gaming(db, request, user_id)
    body = _validate(UpdateGamingProjectRequest, await _read_body(request))
    project = await GamingProjectRepository.update(
        db, project_id, user_id, **body.model_dump(exclude_unset=True, mode="json")
    )
    if project is None:
        raise HTTPException(status_code=404, detail="Gaming project not found")
    return project


@router.delete("/projects/{project_id}")
async def delete_gaming_project(
    project_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user_id = get_authenticated_user_id(request, get_config())
    await _require_gaming(db, request, user_id)
    deleted = await GamingProjectRepository.delete(db, project_id, user_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Gaming project not found")
    return {"deleted": True}
