"""Persistence for gaming projects (plan 021).

One row per uploaded video task or LIVE session segment that will be turned
into 9:16 clips with the facecam on top. ``config`` and ``detection`` are
JSONB blobs owned by later slices; this layer only stores and returns them.
"""

from __future__ import annotations

import json
import logging
from typing import Any, Dict, List, Optional
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

_PROJECT_COLUMNS = """
    id, user_id, task_id, live_session_id, status, config, detection,
    game_title, game_confidence, created_at, updated_at
"""

# Columns PATCH /gaming/projects/{id} may write. ``status`` is owned by the
# detection pipeline and is deliberately not editable here.
_UPDATABLE_FIELDS = {"config", "game_title", "game_confidence"}
_DETECTION_STATUSES = {"detected", "needs_manual", "error"}


def _json_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return None


class GamingProjectRepository:
    """Repository for the ``gaming_projects`` table."""

    @staticmethod
    def _serialize(row: Any) -> Dict[str, Any]:
        data = dict(row._mapping)
        for key in ("created_at", "updated_at"):
            value = data.get(key)
            data[key] = value.isoformat() if value is not None else None
        for key in ("config", "detection"):
            data[key] = _json_value(data.get(key))
        return data

    @staticmethod
    async def create(
        db: AsyncSession,
        *,
        user_id: str,
        task_id: Optional[str] = None,
        live_session_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Insert a project in ``pending`` status and return the stored row."""
        project_id = str(uuid4())
        result = await db.execute(
            text(
                f"""
                INSERT INTO gaming_projects (id, user_id, task_id, live_session_id)
                VALUES (:id, :user_id, :task_id, :live_session_id)
                RETURNING {_PROJECT_COLUMNS}
                """
            ),
            {
                "id": project_id,
                "user_id": user_id,
                "task_id": task_id,
                "live_session_id": live_session_id,
            },
        )
        row = result.fetchone()
        await db.commit()
        logger.info("Created gaming project %s for user %s", project_id, user_id)
        return GamingProjectRepository._serialize(row)

    @staticmethod
    async def list_for_user(
        db: AsyncSession, user_id: str, limit: int = 100
    ) -> List[Dict[str, Any]]:
        """The user's projects, newest first."""
        result = await db.execute(
            text(
                f"""
                SELECT {_PROJECT_COLUMNS}
                FROM gaming_projects
                WHERE user_id = :user_id
                ORDER BY created_at DESC
                LIMIT :limit
                """
            ),
            {"user_id": user_id, "limit": limit},
        )
        return [GamingProjectRepository._serialize(row) for row in result.fetchall()]

    @staticmethod
    async def get(
        db: AsyncSession, project_id: str, user_id: str
    ) -> Optional[Dict[str, Any]]:
        """One project owned by the user; ``None`` when missing or foreign."""
        result = await db.execute(
            text(
                f"""
                SELECT {_PROJECT_COLUMNS}
                FROM gaming_projects
                WHERE id = :id AND user_id = :user_id
                """
            ),
            {"id": project_id, "user_id": user_id},
        )
        row = result.fetchone()
        return GamingProjectRepository._serialize(row) if row else None

    @staticmethod
    async def update(
        db: AsyncSession,
        project_id: str,
        user_id: str,
        **fields: Any,
    ) -> Optional[Dict[str, Any]]:
        """Update only the provided editable fields; ``None`` clears nullable ones."""
        assignments: List[str] = []
        params: Dict[str, Any] = {"id": project_id, "user_id": user_id}
        for key, value in fields.items():
            if key not in _UPDATABLE_FIELDS:
                continue
            if key == "config":
                assignments.append("config = CAST(:config AS JSONB)")
                params["config"] = json.dumps(value)
            else:
                assignments.append(f"{key} = :{key}")
                params[key] = value
        if not assignments:
            return None
        assignments.append("updated_at = NOW()")
        result = await db.execute(
            text(
                f"""
                UPDATE gaming_projects
                SET {', '.join(assignments)}
                WHERE id = :id AND user_id = :user_id
                RETURNING {_PROJECT_COLUMNS}
                """
            ),
            params,
        )
        row = result.fetchone()
        await db.commit()
        return GamingProjectRepository._serialize(row) if row else None

    @staticmethod
    async def begin_detection(
        db: AsyncSession, project_id: str, user_id: str
    ) -> Optional[Dict[str, Any]]:
        """Claim a project for detection without replacing a running job."""
        result = await db.execute(
            text(
                f"""
                UPDATE gaming_projects
                SET status = 'detecting',
                    detection = CAST(:detection AS JSONB),
                    updated_at = NOW()
                WHERE id = :id AND user_id = :user_id AND status <> 'detecting'
                RETURNING {_PROJECT_COLUMNS}
                """
            ),
            {
                "id": project_id,
                "user_id": user_id,
                "detection": json.dumps({"schema_version": 1, "state": "detecting"}),
            },
        )
        row = result.fetchone()
        await db.commit()
        return GamingProjectRepository._serialize(row) if row else None

    @staticmethod
    async def update_detection(
        db: AsyncSession,
        project_id: str,
        user_id: str,
        *,
        status: str,
        detection: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        """Persist a worker-owned detection result."""
        if status not in _DETECTION_STATUSES:
            raise ValueError(f"Invalid Gaming detection status: {status}")
        result = await db.execute(
            text(
                f"""
                UPDATE gaming_projects
                SET status = :status,
                    detection = CAST(:detection AS JSONB),
                    updated_at = NOW()
                WHERE id = :id AND user_id = :user_id
                RETURNING {_PROJECT_COLUMNS}
                """
            ),
            {
                "id": project_id,
                "user_id": user_id,
                "status": status,
                "detection": json.dumps(detection),
            },
        )
        row = result.fetchone()
        await db.commit()
        return GamingProjectRepository._serialize(row) if row else None

    @staticmethod
    async def delete(db: AsyncSession, project_id: str, user_id: str) -> bool:
        """Delete a project owned by the user. Returns True when a row went away."""
        result = await db.execute(
            text(
                """
                DELETE FROM gaming_projects
                WHERE id = :id AND user_id = :user_id
                RETURNING id
                """
            ),
            {"id": project_id, "user_id": user_id},
        )
        deleted = result.fetchone() is not None
        await db.commit()
        return deleted

    @staticmethod
    async def source_exists(
        db: AsyncSession,
        user_id: str,
        task_id: Optional[str] = None,
        live_session_id: Optional[str] = None,
    ) -> bool:
        """True when the referenced task or LIVE session exists and is the user's."""
        if task_id is not None:
            result = await db.execute(
                text(
                    """
                    SELECT 1 FROM tasks
                    WHERE id = :id AND user_id = :user_id
                    LIMIT 1
                    """
                ),
                {"id": task_id, "user_id": user_id},
            )
            return result.fetchone() is not None
        if live_session_id is not None:
            result = await db.execute(
                text(
                    """
                    SELECT 1 FROM live_stream_sessions
                    WHERE id = :id AND user_id = :user_id
                    LIMIT 1
                    """
                ),
                {"id": live_session_id, "user_id": user_id},
            )
            return result.fetchone() is not None
        return False
