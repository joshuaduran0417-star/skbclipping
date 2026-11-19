"""Global provider quotas (Pexels, YouTube) backed by Redis.

Counters are shared by every container. A reservation takes N units from every
window at once, or from none of them, in a single Lua script.
"""

from __future__ import annotations

import asyncio
import logging
import math
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Sequence
from zoneinfo import ZoneInfo

from .config import get_config
from .workers.job_queue import JobQueue

logger = logging.getLogger(__name__)

REDIS_TIMEOUT_SECONDS: float = 2.0
WINDOW_TTL_MARGIN_SECONDS = 60
PACIFIC = ZoneInfo("America/Los_Angeles")

PEXELS_REQUEST_UNITS = 1
YOUTUBE_UPLOAD_UNITS = 1600
YOUTUBE_METRICS_UNITS = 1
PEXELS_PAUSE_MAX_SECONDS = 3600
PEXELS_BLOCK_KEY = "quota:pexels:paused"
NO_BLOCK_KEY = "quota:none"

_YOUTUBE_KINDS = {"upload", "metrics_cron", "metrics_manual"}

PoolFactory = Callable[[], Awaitable[Any]]


class QuotaExhausted(Exception):
    def __init__(self, retry_after: int, window: str):
        super().__init__(f"Provider quota exhausted: {window}")
        self.retry_after = max(1, int(retry_after))
        self.window = window


class QuotaUnavailable(Exception):
    """Redis failed or took longer than the timeout."""


@dataclass(frozen=True)
class Window:
    name: str
    key: str
    limit: int
    ttl: int


# KEYS[1] = block key, KEYS[2..n+1] = windows
# ARGV[1] = units, ARGV[2..n+1] = limits, ARGV[n+2..2n+1] = TTLs
RESERVE_SCRIPT = """
local block_ttl = redis.call('TTL', KEYS[1])
if block_ttl ~= -2 then
  return {0, 0, block_ttl}
end
local n = #KEYS - 1
local units = tonumber(ARGV[1])
for i = 1, n do
  local current = tonumber(redis.call('GET', KEYS[i + 1]) or '0')
  if current + units > tonumber(ARGV[i + 1]) then
    return {0, i, redis.call('TTL', KEYS[i + 1])}
  end
end
for i = 1, n do
  redis.call('INCRBY', KEYS[i + 1], units)
  if redis.call('TTL', KEYS[i + 1]) < 0 then
    redis.call('EXPIRE', KEYS[i + 1], tonumber(ARGV[n + 1 + i]))
  end
end
return {1, 0, 0}
"""


def enabled() -> bool:
    return bool(getattr(get_config(), "provider_quotas_enabled", False))


def _utc(now: datetime | None) -> datetime:
    if now is None:
        return datetime.now(timezone.utc)
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def pacific_day(now: datetime | None = None) -> str:
    return _utc(now).astimezone(PACIFIC).strftime("%Y-%m-%d")


def seconds_until_pacific_midnight(now: datetime | None = None) -> int:
    local = _utc(now).astimezone(PACIFIC)
    next_day = local.date() + timedelta(days=1)
    midnight = datetime(
        next_day.year, next_day.month, next_day.day, tzinfo=PACIFIC
    )
    seconds = (
        midnight.astimezone(timezone.utc) - local.astimezone(timezone.utc)
    ).total_seconds()
    return max(1, math.ceil(seconds))


def _seconds_until_next_hour(now: datetime) -> int:
    nxt = now.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    return max(1, math.ceil((nxt - now).total_seconds()))


def _seconds_until_next_month(now: datetime) -> int:
    year, month = (now.year + 1, 1) if now.month == 12 else (now.year, now.month + 1)
    nxt = datetime(year, month, 1, tzinfo=timezone.utc)
    return max(1, math.ceil((nxt - now).total_seconds()))


def pexels_windows(interactive: bool, now: datetime | None = None) -> list[Window]:
    config = get_config()
    moment = _utc(now)
    hour_suffix = moment.strftime("%Y%m%d%H")
    hour_ttl = _seconds_until_next_hour(moment) + WINDOW_TTL_MARGIN_SECONDS
    windows = [
        Window(
            "pexels_hour",
            f"quota:pexels:h:{hour_suffix}",
            getattr(config, "pexels_quota_per_hour", 160),
            hour_ttl,
        )
    ]
    if interactive:
        windows.append(
            Window(
                "pexels_hour_interactive",
                f"quota:pexels:hi:{hour_suffix}",
                getattr(config, "pexels_quota_interactive_per_hour", 120),
                hour_ttl,
            )
        )
    windows.append(
        Window(
            "pexels_month",
            f"quota:pexels:m:{moment.strftime('%Y%m')}",
            getattr(config, "pexels_quota_per_month", 16000),
            _seconds_until_next_month(moment) + WINDOW_TTL_MARGIN_SECONDS,
        )
    )
    return windows


def youtube_windows(kind: str, now: datetime | None = None) -> list[Window]:
    if kind not in _YOUTUBE_KINDS:
        raise ValueError(f"Unknown YouTube quota kind: {kind}")
    config = get_config()
    day = pacific_day(now)
    ttl = seconds_until_pacific_midnight(now) + WINDOW_TTL_MARGIN_SECONDS
    windows = [
        Window(
            "youtube_day",
            f"quota:youtube:d:{day}",
            getattr(config, "youtube_quota_units_per_day", 8500),
            ttl,
        )
    ]
    if kind == "metrics_cron":
        windows.append(
            Window(
                "youtube_metrics_cron",
                f"quota:youtube:dc:{day}",
                getattr(config, "youtube_quota_cron_metrics_units_per_day", 1000),
                ttl,
            )
        )
    elif kind == "metrics_manual":
        windows.append(
            Window(
                "youtube_metrics_manual",
                f"quota:youtube:dm:{day}",
                getattr(config, "youtube_quota_manual_metrics_units_per_day", 500),
                ttl,
            )
        )
    return windows


def youtube_block_key(now: datetime | None = None) -> str:
    return f"quota:youtube:blocked:{pacific_day(now)}"


async def reserve(
    units: int,
    windows: Sequence[Window],
    *,
    block_key: str | None = None,
    pool_factory: PoolFactory | None = None,
) -> None:
    if not enabled():
        return
    if units < 1 or not windows:
        raise ValueError("units must be >= 1 and windows must not be empty")
    n = len(windows)

    async def _run():
        pool = await (pool_factory or JobQueue.get_pool)()
        return await pool.eval(
            RESERVE_SCRIPT,
            n + 1,
            block_key or NO_BLOCK_KEY,
            *[w.key for w in windows],
            units,
            *[w.limit for w in windows],
            *[w.ttl for w in windows],
        )

    try:
        result = await asyncio.wait_for(_run(), REDIS_TIMEOUT_SECONDS)
    except Exception as exc:
        logger.warning("Provider quota store unavailable (%s)", type(exc).__name__)
        raise QuotaUnavailable() from None

    ok, index, ttl = [int(x) for x in result]
    if ok == 1:
        return
    if index == 0:
        logger.warning("Provider quota exhausted: %s", "blocked")
        raise QuotaExhausted(ttl if ttl > 0 else 3600, "blocked")
    window = windows[index - 1]
    logger.warning("Provider quota exhausted: %s", window.name)
    raise QuotaExhausted(ttl if ttl > 0 else window.ttl, window.name)


async def block(
    block_key: str, seconds: int, *, pool_factory: PoolFactory | None = None
) -> None:
    if not enabled():
        return

    async def _run():
        pool = await (pool_factory or JobQueue.get_pool)()
        await pool.set(block_key, "1", ex=max(1, int(seconds)))

    try:
        await asyncio.wait_for(_run(), REDIS_TIMEOUT_SECONDS)
    except Exception as exc:
        logger.warning("Provider quota store unavailable (%s)", type(exc).__name__)


async def claim_cooldown(
    key: str, seconds: int, *, pool_factory: PoolFactory | None = None
) -> int | None:
    if not enabled():
        return None

    async def _run():
        pool = await (pool_factory or JobQueue.get_pool)()
        if await pool.set(key, "1", nx=True, ex=seconds):
            return None
        ttl = int(await pool.ttl(key))
        return min(seconds, max(1, ttl))

    try:
        return await asyncio.wait_for(_run(), REDIS_TIMEOUT_SECONDS)
    except Exception as exc:
        logger.warning("Provider quota store unavailable (%s)", type(exc).__name__)
        raise QuotaUnavailable() from None


async def reserve_pexels(
    *, interactive: bool, pool_factory: PoolFactory | None = None
) -> None:
    await reserve(
        PEXELS_REQUEST_UNITS,
        pexels_windows(interactive),
        block_key=PEXELS_BLOCK_KEY,
        pool_factory=pool_factory,
    )


async def pause_pexels(
    until_epoch: float, *, pool_factory: PoolFactory | None = None
) -> None:
    await block(
        PEXELS_BLOCK_KEY,
        min(PEXELS_PAUSE_MAX_SECONDS, max(1, math.ceil(until_epoch - time.time()))),
        pool_factory=pool_factory,
    )


async def reserve_youtube(
    kind: str, *, pool_factory: PoolFactory | None = None
) -> None:
    units = YOUTUBE_UPLOAD_UNITS if kind == "upload" else YOUTUBE_METRICS_UNITS
    await reserve(
        units,
        youtube_windows(kind),
        block_key=youtube_block_key(),
        pool_factory=pool_factory,
    )


async def block_youtube_until_reset(
    *, pool_factory: PoolFactory | None = None
) -> None:
    await block(
        youtube_block_key(),
        seconds_until_pacific_midnight(),
        pool_factory=pool_factory,
    )


async def reserve_youtube_user_upload(
    user_id: str, daily_cap: int, *, pool_factory: PoolFactory | None = None
) -> None:
    await reserve(
        1,
        [
            Window(
                "youtube_user_uploads",
                f"quota:youtube:u:{user_id}:{pacific_day()}",
                max(1, daily_cap),
                seconds_until_pacific_midnight() + WINDOW_TTL_MARGIN_SECONDS,
            )
        ],
        pool_factory=pool_factory,
    )
