"""Cron that closes live sessions whose capture job is gone."""

from __future__ import annotations

import logging

from arq.constants import in_progress_key_prefix, job_key_prefix

from ..database import AsyncSessionLocal
from ..repositories.live_session_repository import LiveSessionRepository

logger = logging.getLogger(__name__)

LIVE_STALE_SECONDS = 300
LIVE_QUEUED_STALE_SECONDS = 900
LIVE_SWEEP_BATCH = 50
ORPHAN_MESSAGE = "The live capture stopped unexpectedly and was closed automatically."


async def sweep_orphaned_live_sessions(ctx: dict) -> dict:
    repository = LiveSessionRepository()
    async with AsyncSessionLocal() as db:
        rows = await repository.list_stale_sessions(
            db,
            stale_seconds=LIVE_STALE_SECONDS,
            queued_stale_seconds=LIVE_QUEUED_STALE_SECONDS,
            limit=LIVE_SWEEP_BATCH,
        )

    closed = 0
    skipped = 0
    for row in rows:
        session_id = row["id"]
        try:
            if row["status"] == "queued":
                job_id = f"live:{session_id}"
                try:
                    alive = await ctx["redis"].exists(
                        job_key_prefix + job_id, in_progress_key_prefix + job_id
                    )
                except Exception:
                    logger.warning(
                        "Could not check live job in Redis session=%s", session_id
                    )
                    skipped += 1
                    continue
                if alive > 0:
                    skipped += 1
                    continue
                statuses = ("queued",)
                stale_seconds = LIVE_QUEUED_STALE_SECONDS
            else:
                statuses = ("recording", "stopping")
                stale_seconds = LIVE_STALE_SECONDS
            async with AsyncSessionLocal() as db:
                final = await repository.close_orphaned(
                    db,
                    session_id,
                    statuses=statuses,
                    stale_seconds=stale_seconds,
                    error=ORPHAN_MESSAGE,
                )
            if final:
                closed += 1
                logger.warning(
                    "Live session %s had no capture job; closed as %s", session_id, final
                )
        except Exception:
            logger.exception("Could not sweep live session %s", session_id)
    return {"checked": len(rows), "closed": closed, "skipped": skipped}
