"""Persistence for live stream capture sessions and their processing intervals."""

from __future__ import annotations

from uuid import uuid4

from sqlalchemy import text


_SESSION_FIELDS = (
    "id", "user_id", "source_url", "source_type", "source_title",
    "source_video_id", "game_title", "status",
    "interval_seconds", "clips_per_interval", "clip_length", "stop_requested",
    "output_format", "subtitle_language",
    "captured_seconds", "error_message", "worker_job_id", "started_at",
    "ended_at", "created_at", "updated_at",
)


def _row_dict(row) -> dict | None:
    if row is None:
        return None
    result = {key: row[key] for key in row.keys()}
    for key in ("started_at", "ended_at", "created_at", "updated_at"):
        if result.get(key) is not None:
            result[key] = result[key].isoformat()
    return result


class LiveSessionRepository:
    async def create(
        self,
        db,
        *,
        user_id,
        url,
        source_type,
        interval_seconds,
        clips_per_interval,
        clip_length,
        output_format="vertical",
        subtitle_language="auto",
    ):
        session_id = uuid4().hex
        result = await db.execute(text("""
            INSERT INTO live_stream_sessions (
                id, user_id, source_url, source_type, interval_seconds,
                clips_per_interval, clip_length, output_format, subtitle_language
            ) VALUES (
                :id, :user, :url, :source, :interval, :clips, :length, :format,
                :subtitle_language
            )
            RETURNING *
        """), {
            "id": session_id, "user": user_id, "url": url, "source": source_type,
            "interval": interval_seconds, "clips": clips_per_interval,
            "length": clip_length, "format": output_format,
            "subtitle_language": subtitle_language,
        })
        await db.commit()
        return _row_dict(result.mappings().first())

    async def get(self, db, session_id: str, user_id: str | None = None) -> dict | None:
        owner_clause = " AND user_id = :user" if user_id else ""
        params = {"id": session_id}
        if user_id:
            params["user"] = user_id
        result = await db.execute(text(
            f"SELECT {', '.join(_SESSION_FIELDS)} FROM live_stream_sessions WHERE id = :id{owner_clause}"
        ), params)
        return _row_dict(result.mappings().first())

    async def list_for_user(self, db, user_id: str, limit: int = 20) -> list[dict]:
        result = await db.execute(text(f"""
            SELECT {', '.join(f's.{field}' for field in _SESSION_FIELDS)},
                   (
                       SELECT COUNT(*)
                       FROM live_stream_segments segment
                       JOIN generated_clips clip ON clip.task_id = segment.task_id
                       WHERE segment.session_id = s.id
                   ) AS clip_count
            FROM live_stream_sessions s
            WHERE s.user_id = :user
            ORDER BY s.created_at DESC
            LIMIT :limit
        """), {"user": user_id, "limit": limit})
        return [_row_dict(row) for row in result.mappings().all()]

    async def set_worker_job(self, db, session_id: str, job_id: str) -> None:
        await db.execute(text("""
            UPDATE live_stream_sessions SET worker_job_id = :job, updated_at = NOW()
            WHERE id = :id AND status = 'queued'
        """), {"id": session_id, "job": job_id})
        await db.commit()

    async def start_capture(
        self, db, session_id: str, title: str, *, game_title: str | None = None
    ) -> bool:
        result = await db.execute(text("""
            UPDATE live_stream_sessions
            SET status = 'recording', source_title = :title,
                game_title = COALESCE(:game_title, game_title),
                started_at = COALESCE(started_at, NOW()), updated_at = NOW()
            WHERE id = :id AND status IN ('queued', 'recording') AND stop_requested = false
        """), {"id": session_id, "title": title, "game_title": game_title})
        await db.commit()
        return result.rowcount == 1

    async def set_source_video_id(
        self, db, session_id: str, source_video_id: str
    ) -> None:
        await db.execute(text("""
            UPDATE live_stream_sessions
            SET source_video_id = :video_id, updated_at = NOW()
            WHERE id = :id AND source_type = 'youtube'
        """), {"id": session_id, "video_id": source_video_id})
        await db.commit()

    async def should_stop(self, db, session_id: str) -> bool:
        result = await db.execute(text("""
            SELECT stop_requested OR status IN ('stopping', 'cancelled', 'error', 'completed')
            FROM live_stream_sessions WHERE id = :id
        """), {"id": session_id})
        value = result.scalar_one_or_none()
        return value is None or bool(value)

    async def request_stop(self, db, session_id: str, user_id: str) -> dict | None:
        await db.execute(text("""
            UPDATE live_stream_sessions
            SET stop_requested = true,
                status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE 'stopping' END,
                ended_at = CASE WHEN status = 'queued' THEN NOW() ELSE ended_at END,
                updated_at = NOW()
            WHERE id = :id AND user_id = :user
              AND status IN ('queued', 'recording', 'stopping')
        """), {"id": session_id, "user": user_id})
        await db.commit()
        return await self.get(db, session_id, user_id)

    async def finish(self, db, session_id: str, *, status: str, error: str | None = None) -> None:
        await db.execute(text("""
            UPDATE live_stream_sessions
            SET status = :status, error_message = :error, ended_at = NOW(), updated_at = NOW()
            WHERE id = :id
        """), {"id": session_id, "status": status, "error": error})
        await db.commit()

    async def touch(self, db, session_id: str) -> None:
        await db.execute(text("""
            UPDATE live_stream_sessions SET updated_at = NOW()
            WHERE id = :id AND status IN ('recording', 'stopping')
        """), {"id": session_id})
        await db.commit()

    async def list_stale_sessions(
        self, db, *, stale_seconds: int, queued_stale_seconds: int, limit: int
    ) -> list[dict]:
        result = await db.execute(text("""
            SELECT id, user_id, status, stop_requested
            FROM live_stream_sessions
            WHERE (status IN ('recording', 'stopping')
                   AND updated_at < NOW() - make_interval(secs => :stale_seconds))
               OR (status = 'queued'
                   AND updated_at < NOW() - make_interval(secs => :queued_stale_seconds))
            ORDER BY updated_at
            LIMIT :limit
        """), {
            "stale_seconds": stale_seconds,
            "queued_stale_seconds": queued_stale_seconds,
            "limit": limit,
        })
        return [dict(row) for row in result.mappings().all()]

    async def close_orphaned(
        self, db, session_id: str, *, statuses: tuple[str, ...],
        stale_seconds: int, error: str,
    ) -> str | None:
        result = await db.execute(text("""
            UPDATE live_stream_sessions
            SET status = CASE
                    WHEN stop_requested AND status = 'queued' THEN 'cancelled'
                    WHEN stop_requested THEN 'completed'
                    ELSE 'error'
                END,
                error_message = CASE WHEN stop_requested THEN NULL ELSE :error END,
                ended_at = NOW(), updated_at = NOW()
            WHERE id = :id AND status = ANY(:statuses)
              AND updated_at < NOW() - make_interval(secs => :stale_seconds)
            RETURNING status
        """), {
            "id": session_id, "statuses": list(statuses),
            "stale_seconds": stale_seconds, "error": error,
        })
        final = result.scalar_one_or_none()
        await db.commit()
        return final

    async def add_captured_seconds(self, db, session_id: str, seconds: int) -> None:
        await db.execute(text("""
            UPDATE live_stream_sessions
            SET captured_seconds = captured_seconds + :seconds, updated_at = NOW()
            WHERE id = :id
        """), {"id": session_id, "seconds": seconds})
        await db.commit()

    async def create_segment(self, db, session_id: str, index: int, duration_seconds: int) -> dict:
        result = await db.execute(text("""
            INSERT INTO live_stream_segments (id, session_id, segment_index, duration_seconds)
            VALUES (:id, :session, :index, :duration)
            RETURNING id, session_id, segment_index, duration_seconds, task_id,
                      status, error_message, created_at, updated_at
        """), {
            "id": uuid4().hex, "session": session_id, "index": index,
            "duration": duration_seconds,
        })
        await db.commit()
        return _row_dict(result.mappings().first())

    async def update_segment(
        self, db, segment_id: str, *, task_id: str | None = None,
        status: str, error: str | None = None,
    ) -> None:
        await db.execute(text("""
            UPDATE live_stream_segments
            SET task_id = COALESCE(:task, task_id), status = :status,
                error_message = :error, updated_at = NOW()
            WHERE id = :id
        """), {"id": segment_id, "task": task_id, "status": status, "error": error})
        await db.commit()

    async def list_segments(self, db, session_id: str) -> list[dict]:
        result = await db.execute(text("""
            SELECT id, session_id, segment_index, duration_seconds, task_id,
                   status, error_message, created_at, updated_at
            FROM live_stream_segments WHERE session_id = :id ORDER BY segment_index
        """), {"id": session_id})
        segments = []
        for row in result.mappings().all():
            item = dict(row)
            for key in ("created_at", "updated_at"):
                item[key] = item[key].isoformat() if item.get(key) else None
            segments.append(item)
        return segments

    async def get_tasks_with_clips(self, db, task_ids: list[str]) -> dict[str, dict]:
        if not task_ids:
            return {}

        result = await db.execute(text("""
            SELECT t.id AS task_id, t.status AS task_status, t.progress_message,
                   t.created_at, t.updated_at,
                   c.id AS clip_id, c.hook_title, c.text, c.duration,
                   c.virality_score, c.clip_order
            FROM tasks t
            LEFT JOIN generated_clips c ON c.task_id = t.id
            WHERE t.id = ANY(:task_ids)
            ORDER BY t.id, c.clip_order
        """), {"task_ids": task_ids})

        tasks: dict[str, dict] = {}
        for row in result.mappings().all():
            task_id = row["task_id"]
            task = tasks.setdefault(
                task_id,
                {
                    "id": task_id,
                    "status": row["task_status"],
                    "progress_message": row["progress_message"],
                    "created_at": row["created_at"],
                    "updated_at": row["updated_at"],
                    "clips": [],
                },
            )
            if row["clip_id"] is None:
                continue
            task["clips"].append({
                "id": row["clip_id"],
                "hook_title": row["hook_title"],
                "text": row["text"],
                "duration": row["duration"],
                "virality_score": row["virality_score"] or 0,
                "video_url": f"/tasks/{task_id}/clips/{row['clip_id']}/file",
            })
        return tasks
