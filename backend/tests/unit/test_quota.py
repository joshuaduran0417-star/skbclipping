import asyncio
import os
import time
from datetime import datetime, timezone
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from src import quota
from src.quota import QuotaExhausted, QuotaUnavailable, Window

REAL_REDIS_URL = os.getenv("QUOTA_TEST_REDIS_URL")


@pytest.fixture(autouse=True)
def _no_real_redis(monkeypatch):
    monkeypatch.setattr(
        quota.JobQueue,
        "get_pool",
        AsyncMock(side_effect=AssertionError("no real Redis")),
    )


@pytest.fixture()
def quotas_on(monkeypatch):
    monkeypatch.setenv("PROVIDER_QUOTAS_ENABLED", "true")


class FakePool:
    def __init__(self, eval_result=None, set_results=(True,), ttl_result=-2):
        self.eval = AsyncMock(return_value=eval_result)
        self.set = AsyncMock(side_effect=list(set_results))
        self.ttl = AsyncMock(return_value=ttl_result)


def factory(pool):
    async def _factory():
        return pool

    return _factory


WINDOWS = [
    Window("first", "k:first", 3, 100),
    Window("second", "k:second", 2, 50),
]


async def test_canned_results(quotas_on):
    ok = FakePool([1, 0, 0])
    await quota.reserve(1, WINDOWS, pool_factory=factory(ok))
    args = ok.eval.await_args.args
    assert args[0] == quota.RESERVE_SCRIPT
    assert args[1:] == (3, quota.NO_BLOCK_KEY, "k:first", "k:second", 1, 3, 2, 100, 50)

    blocked = FakePool([0, 0, 30])
    with pytest.raises(QuotaExhausted) as info:
        await quota.reserve(
            1, WINDOWS, block_key="q:block", pool_factory=factory(blocked)
        )
    assert info.value.retry_after == 30
    assert info.value.window == "blocked"

    missing = FakePool([0, 1, -2])
    with pytest.raises(QuotaExhausted) as info:
        await quota.reserve(1, WINDOWS, pool_factory=factory(missing))
    assert info.value.window == "first"
    assert info.value.retry_after == 100

    second = FakePool([0, 2, 50])
    with pytest.raises(QuotaExhausted) as info:
        await quota.reserve(1, WINDOWS, pool_factory=factory(second))
    assert info.value.window == "second"
    assert info.value.retry_after == 50


async def test_redis_errors_fail_closed(quotas_on):
    async def broken_factory():
        raise ConnectionError()

    with pytest.raises(QuotaUnavailable):
        await quota.reserve(1, WINDOWS, pool_factory=broken_factory)
    with pytest.raises(QuotaUnavailable):
        await quota.claim_cooldown("cd:x", 900, pool_factory=broken_factory)
    await quota.block("q:block", 30, pool_factory=broken_factory)

    pool = FakePool()
    pool.eval = AsyncMock(side_effect=ConnectionError())
    pool.set = AsyncMock(side_effect=ConnectionError())
    with pytest.raises(QuotaUnavailable):
        await quota.reserve(1, WINDOWS, pool_factory=factory(pool))
    with pytest.raises(QuotaUnavailable):
        await quota.claim_cooldown("cd:x", 900, pool_factory=factory(pool))
    await quota.block("q:block", 30, pool_factory=factory(pool))

    async def slow(*_args, **_kwargs):
        await asyncio.sleep(3)

    slow_pool = FakePool()
    slow_pool.eval = slow
    slow_pool.set = slow
    start = time.monotonic()
    with pytest.raises(QuotaUnavailable):
        await quota.reserve(1, WINDOWS, pool_factory=factory(slow_pool))
    with pytest.raises(QuotaUnavailable):
        await quota.claim_cooldown("cd:x", 900, pool_factory=factory(slow_pool))
    await quota.block("q:block", 30, pool_factory=factory(slow_pool))
    assert time.monotonic() - start < 8


async def test_disabled_never_touches_redis(monkeypatch):
    called = AsyncMock()
    for value in ("false", None):
        if value is None:
            monkeypatch.setattr(quota, "get_config", lambda: object())
        else:
            monkeypatch.setenv("PROVIDER_QUOTAS_ENABLED", value)
        await quota.reserve(1, WINDOWS, pool_factory=called)
        await quota.block("q:block", 30, pool_factory=called)
        assert await quota.claim_cooldown("cd:x", 900, pool_factory=called) is None
    called.assert_not_called()


def test_pacific_window():
    before = datetime(2026, 11, 18, 7, 59, 59, tzinfo=timezone.utc)
    assert quota.pacific_day(before) == "2026-11-17"
    assert quota.seconds_until_pacific_midnight(before) == 1
    after = datetime(2026, 11, 18, 8, 0, 0, tzinfo=timezone.utc)
    assert quota.pacific_day(after) == "2026-11-18"
    assert quota.seconds_until_pacific_midnight(after) == 86400
    long_day = datetime(2026, 11, 1, 7, 0, 0, tzinfo=timezone.utc)
    assert quota.seconds_until_pacific_midnight(long_day) == 90000
    short_day = datetime(2026, 3, 8, 8, 0, 0, tzinfo=timezone.utc)
    assert quota.seconds_until_pacific_midnight(short_day) == 82800
    naive = datetime(2026, 11, 18, 8, 0, 0)
    assert quota.pacific_day(naive) == "2026-11-18"


def test_window_builders(quotas_on):
    now = datetime(2026, 12, 31, 23, 30, 0, tzinfo=timezone.utc)
    windows = quota.pexels_windows(True, now)
    assert [w.name for w in windows] == [
        "pexels_hour",
        "pexels_hour_interactive",
        "pexels_month",
    ]
    assert windows[0].key == "quota:pexels:h:2026123123"
    assert windows[1].key == "quota:pexels:hi:2026123123"
    assert windows[0].ttl == 1800 + 60
    assert windows[2].key == "quota:pexels:m:202612"
    assert windows[2].ttl == 1800 + 60
    assert [w.limit for w in windows] == [160, 120, 16000]
    assert [w.name for w in quota.pexels_windows(False, now)] == [
        "pexels_hour",
        "pexels_month",
    ]
    cron = quota.youtube_windows("metrics_cron", now)
    assert [w.name for w in cron] == ["youtube_day", "youtube_metrics_cron"]
    assert [w.limit for w in cron] == [8500, 1000]
    manual = quota.youtube_windows("metrics_manual", now)
    assert [w.limit for w in manual] == [8500, 500]
    assert len(quota.youtube_windows("upload", now)) == 1
    assert quota.youtube_block_key(now) == "quota:youtube:blocked:2026-12-31"


def test_invalid_arguments(quotas_on):
    with pytest.raises(ValueError):
        quota.youtube_windows("bogus")
    with pytest.raises(ValueError):
        asyncio.run(quota.reserve(0, WINDOWS, pool_factory=factory(FakePool())))
    with pytest.raises(ValueError):
        asyncio.run(quota.reserve(1, [], pool_factory=factory(FakePool())))


async def test_claim_cooldown(quotas_on):
    first = FakePool(set_results=(True,))
    assert await quota.claim_cooldown("cd:p1", 900, pool_factory=factory(first)) is None
    second = FakePool(set_results=(None,), ttl_result=900)
    assert await quota.claim_cooldown("cd:p1", 900, pool_factory=factory(second)) == 900
    long_ttl = FakePool(set_results=(None,), ttl_result=5000)
    assert await quota.claim_cooldown("cd:p1", 900, pool_factory=factory(long_ttl)) == 900
    gone = FakePool(set_results=(None,), ttl_result=-2)
    assert await quota.claim_cooldown("cd:p1", 900, pool_factory=factory(gone)) == 1


async def test_pause_pexels_is_capped(monkeypatch):
    block = AsyncMock()
    monkeypatch.setattr(quota, "block", block)
    await quota.pause_pexels(time.time() + 99999)
    assert block.await_args.args == (quota.PEXELS_BLOCK_KEY, 3600)
    await quota.pause_pexels(time.time() - 100)
    assert block.await_args.args == (quota.PEXELS_BLOCK_KEY, 1)


async def test_helpers_forward_arguments(quotas_on):
    pool = FakePool([1, 0, 0])
    await quota.reserve_youtube("upload", pool_factory=factory(pool))
    args = pool.eval.await_args.args
    assert args[2] == quota.youtube_block_key()
    assert args[4] == 1600
    await quota.reserve_youtube("metrics_cron", pool_factory=factory(pool))
    assert pool.eval.await_args.args[1] == 3
    assert pool.eval.await_args.args[5] == 1
    await quota.reserve_pexels(interactive=False, pool_factory=factory(pool))
    assert pool.eval.await_args.args[2] == quota.PEXELS_BLOCK_KEY
    await quota.reserve_youtube_user_upload("u1", 0, pool_factory=factory(pool))
    args = pool.eval.await_args.args
    assert args[2] == quota.NO_BLOCK_KEY
    assert args[3].startswith("quota:youtube:u:u1:")
    assert args[5] == 1  # limit: max(1, 0)
    await quota.block_youtube_until_reset(pool_factory=factory(pool))
    assert pool.set.await_args.args[0] == quota.youtube_block_key()


# ---- real Redis (throwaway instance only) ----

needs_redis = pytest.mark.skipif(
    not REAL_REDIS_URL, reason="QUOTA_TEST_REDIS_URL not set"
)


@pytest.fixture()
async def real_redis():
    import redis.asyncio as aioredis

    client = aioredis.Redis.from_url(REAL_REDIS_URL)
    try:
        yield client
    finally:
        await client.aclose()


def _name() -> str:
    return f"quota-test:{uuid4().hex}"


@needs_redis
async def test_reserve_refuses_without_writing(quotas_on, real_redis):
    base = _name()
    windows = [
        Window("total", f"{base}:total", 3, 100),
        Window("sub", f"{base}:sub", 2, 50),
    ]
    pool = factory(real_redis)
    await quota.reserve(1, windows, pool_factory=pool)
    await quota.reserve(1, windows, pool_factory=pool)
    with pytest.raises(QuotaExhausted) as info:
        await quota.reserve(1, windows, pool_factory=pool)
    assert info.value.window == "sub"
    assert await real_redis.get(windows[0].key) == b"2"
    assert await real_redis.get(windows[1].key) == b"2"
    assert 0 < await real_redis.ttl(windows[0].key) <= 100
    assert 0 < await real_redis.ttl(windows[1].key) <= 50
    await real_redis.delete(windows[0].key, windows[1].key)


@needs_redis
async def test_concurrent_reserve_is_atomic(quotas_on, real_redis):
    window = Window("w", f"{_name()}:w", 20, 100)
    pool = factory(real_redis)

    async def attempt():
        try:
            await quota.reserve(1, [window], pool_factory=pool)
            return True
        except QuotaExhausted:
            return False

    results = await asyncio.gather(*[attempt() for _ in range(50)])
    assert sum(results) == 20
    assert await real_redis.get(window.key) == b"20"
    await real_redis.delete(window.key)


@needs_redis
async def test_units_over_limit(quotas_on, real_redis):
    window = Window("w", f"{_name()}:w", 1500, 100)
    with pytest.raises(QuotaExhausted):
        await quota.reserve(1600, [window], pool_factory=factory(real_redis))
    assert await real_redis.exists(window.key) == 0


@needs_redis
async def test_block_key_refuses(quotas_on, real_redis):
    base = _name()
    block_key = f"{base}:block"
    window = Window("w", f"{base}:w", 10, 100)
    await real_redis.set(block_key, 1, ex=30)
    with pytest.raises(QuotaExhausted) as info:
        await quota.reserve(
            1, [window], block_key=block_key, pool_factory=factory(real_redis)
        )
    assert info.value.window == "blocked"
    assert 0 < info.value.retry_after <= 30
    assert await real_redis.exists(window.key) == 0
    await real_redis.delete(block_key)
