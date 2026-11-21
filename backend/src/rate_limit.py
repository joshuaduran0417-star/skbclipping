"""Per-user fixed-window rate limiter backed by Redis."""

from __future__ import annotations

import asyncio
import logging
from typing import Awaitable, Callable

from fastapi import HTTPException, Request

from .api.errors import RATE_LIMIT_DETAIL, RATE_LIMIT_UNAVAILABLE_DETAIL
from .auth_headers import extract_api_key, get_signed_user_id, hash_api_key
from .config import get_config

logger = logging.getLogger(__name__)

REDIS_TIMEOUT_SECONDS: float = 2.0

# group -> (Config attribute with the limit, window in seconds, fail_open)
GROUPS: dict[str, tuple[str, int, bool]] = {
    "email": ("rate_limit_email_per_hour", 3600, False),
    "password_reset": ("rate_limit_password_reset_per_hour", 3600, False),
    "verification": ("rate_limit_verification_per_hour", 3600, False),
    "ai": ("rate_limit_ai_per_minute", 60, False),
    "publish": ("rate_limit_publish_per_minute", 60, False),
    "tasks": ("rate_limit_tasks_per_minute", 60, True),
    "api_keys": ("rate_limit_api_keys_per_hour", 3600, False),
    "footage": ("rate_limit_footage_per_minute", 60, True),
    "footage_fetch": ("rate_limit_footage_fetch_per_hour", 3600, False),
    "metrics": ("rate_limit_metrics_per_hour", 3600, False),
}


def rate_limit_bucket(request: Request, config) -> str | None:
    """Identify the caller without touching the database."""
    try:
        return "u:" + get_signed_user_id(request, config)
    except HTTPException:
        pass
    raw_key = extract_api_key(request)
    if raw_key:
        return "k:" + hash_api_key(raw_key)[:16]
    return None


async def charge(request: Request, group: str) -> None:
    """Count one hit for the caller in ``group``; raise 429/503 when refused."""
    if group not in GROUPS:
        raise ValueError(f"Unknown rate limit group: {group}")
    attr, window, fail_open = GROUPS[group]

    config = get_config()
    if not config.rate_limit_enabled:
        return

    bucket = rate_limit_bucket(request, config)
    if bucket is None:
        return

    key = f"rl:{group}:{bucket}"

    async def _hit():
        pool = await request.app.state.queue_adapter.get_pool()
        async with pool.pipeline(transaction=True) as pipe:
            pipe.incr(key)
            pipe.expire(key, window, nx=True)
            pipe.ttl(key)
            return await pipe.execute()

    try:
        count, _, ttl = await asyncio.wait_for(_hit(), REDIS_TIMEOUT_SECONDS)
    except Exception:
        if fail_open:
            logger.warning(
                "Rate limiter unavailable for group %s; allowing request",
                group,
                exc_info=True,
            )
            return
        logger.exception("Rate limiter unavailable for group %s", group)
        raise HTTPException(503, RATE_LIMIT_UNAVAILABLE_DETAIL)

    if count > getattr(config, attr):
        logger.warning("Rate limit exceeded: group=%s bucket=%s", group, bucket)
        raise HTTPException(
            status_code=429,
            detail=RATE_LIMIT_DETAIL,
            headers={"Retry-After": str(max(1, ttl))},
        )


def limit_user(group: str) -> Callable[[Request], Awaitable[None]]:
    if group not in GROUPS:
        raise ValueError(f"Unknown rate limit group: {group}")

    async def dependency(request: Request) -> None:
        await charge(request, group)

    dependency.rate_limit_group = group  # type: ignore[attr-defined]
    return dependency
