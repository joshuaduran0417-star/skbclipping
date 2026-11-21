import hashlib
import hmac
import logging
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import redis.exceptions
from fastapi import Depends, Request
from httpx import ASGITransport, AsyncClient

from src import rate_limit
from src.api.errors import RATE_LIMIT_DETAIL, RATE_LIMIT_UNAVAILABLE_DETAIL
from src.config import Config, set_config_override
from src.main import create_app
from src.rate_limit import limit_user

SECRET = "test-secret"


class FakePipeline:
    def __init__(self, fake):
        self.fake = fake
        self.ops = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    def incr(self, key):
        self.ops.append(("incr", key))
        return self

    def expire(self, key, seconds, nx=False):
        self.ops.append(("expire", key, seconds, nx))
        return self

    def ttl(self, key):
        self.ops.append(("ttl", key))
        return self

    async def execute(self):
        store = self.fake.store
        out = []
        for op in self.ops:
            if op[0] == "incr":
                entry = store.setdefault(op[1], [0, None])
                entry[0] += 1
                out.append(entry[0])
            elif op[0] == "expire":
                _, key, seconds, nx = op
                entry = store.get(key)
                if entry is None or (nx and entry[1] is not None):
                    out.append(False)
                else:
                    entry[1] = seconds
                    out.append(True)
            else:
                entry = store.get(op[1])
                out.append(-2 if entry is None else (-1 if entry[1] is None else entry[1]))
        return out


class FakeRedis:
    def __init__(self):
        self.store: dict[str, list] = {}
        self.transactions = []
        self.pipelines = []

    def pipeline(self, transaction=None):
        self.transactions.append(transaction)
        pipe = FakePipeline(self)
        self.pipelines.append(pipe)
        return pipe


def signed_headers(user_id="user-1"):
    ts = str(int(time.time()))
    sig = hmac.new(SECRET.encode(), f"{user_id}:{ts}".encode(), hashlib.sha256).hexdigest()
    return {
        "x-supoclip-user-id": user_id,
        "x-supoclip-ts": ts,
        "x-supoclip-signature": sig,
    }


def make_app(adapter):
    config = Config()
    config.backend_auth_secret = SECRET
    config.allow_unsigned_backend_auth = False
    config.rate_limit_enabled = True
    app = create_app(config=config, queue_adapter=adapter)

    async def ok():
        return {"ok": True}

    for group in rate_limit.GROUPS:
        app.add_api_route(
            f"/_rl/{group}",
            ok,
            methods=["POST"],
            dependencies=[Depends(limit_user(group))],
        )
    return app


def adapter_for(fake):
    return SimpleNamespace(get_pool=AsyncMock(return_value=fake))


@pytest.fixture()
def fake():
    return FakeRedis()


@pytest.fixture()
async def client(fake):
    app = make_app(adapter_for(fake))
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            yield c
    finally:
        set_config_override(None)


async def make_client(adapter):
    app = make_app(adapter)
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://t")


async def test_email_limit_returns_429_with_retry_after(client):
    h = signed_headers()
    for _ in range(5):
        assert (await client.post("/_rl/email", headers=h)).status_code == 200
    r = await client.post("/_rl/email", headers=h)
    assert r.status_code == 429
    assert r.json()["detail"] == RATE_LIMIT_DETAIL
    assert 1 <= int(r.headers["Retry-After"]) <= 3600


async def test_buckets_are_per_user(client):
    for _ in range(6):
        await client.post("/_rl/email", headers=signed_headers("a"))
    assert (await client.post("/_rl/email", headers=signed_headers("a"))).status_code == 429
    assert (await client.post("/_rl/email", headers=signed_headers("b"))).status_code == 200


async def test_api_key_and_signed_buckets_are_separate(client, fake):
    for _ in range(5):
        assert (await client.post("/_rl/email", headers={"x-api-key": "sk_one"})).status_code == 200
    assert (await client.post("/_rl/email", headers={"x-api-key": "sk_one"})).status_code == 429
    assert (await client.post("/_rl/email", headers={"x-api-key": "sk_two"})).status_code == 200
    assert (await client.post("/_rl/email", headers=signed_headers())).status_code == 200
    keys = list(fake.store)
    assert any(k.startswith("rl:email:k:") for k in keys)
    assert any(k.startswith("rl:email:u:") for k in keys)


async def test_signed_identity_takes_precedence(client, fake):
    h = signed_headers()
    for i in range(5):
        r = await client.post("/_rl/email", headers={**h, "x-api-key": f"sk_{i}"})
        assert r.status_code == 200
    r = await client.post("/_rl/email", headers={**h, "x-api-key": "sk_5"})
    assert r.status_code == 429
    assert list(fake.store) == ["rl:email:u:user-1"]


async def test_no_credentials_not_limited():
    adapter = SimpleNamespace(
        get_pool=AsyncMock(side_effect=redis.exceptions.ConnectionError("down"))
    )
    c = await make_client(adapter)
    try:
        async with c:
            assert (await c.post("/_rl/email")).status_code == 200
            bad = {**signed_headers(), "x-supoclip-signature": "bad"}
            assert (await c.post("/_rl/email", headers=bad)).status_code == 200
        adapter.get_pool.assert_not_called()
    finally:
        set_config_override(None)


async def test_redis_down_fails_closed(caplog):
    adapter = SimpleNamespace(
        get_pool=AsyncMock(side_effect=redis.exceptions.ConnectionError("down"))
    )
    c = await make_client(adapter)
    try:
        with caplog.at_level(logging.ERROR, logger="src.rate_limit"):
            async with c:
                r = await c.post("/_rl/email", headers=signed_headers())
        assert r.status_code == 503
        assert r.json()["detail"] == RATE_LIMIT_UNAVAILABLE_DETAIL
        recs = [x for x in caplog.records if x.levelno == logging.ERROR and x.name == "src.rate_limit"]
        assert recs and recs[0].exc_info
    finally:
        set_config_override(None)


async def test_redis_down_tasks_fails_open(caplog):
    adapter = SimpleNamespace(
        get_pool=AsyncMock(side_effect=redis.exceptions.ConnectionError("down"))
    )
    c = await make_client(adapter)
    try:
        with caplog.at_level(logging.WARNING, logger="src.rate_limit"):
            async with c:
                r = await c.post("/_rl/tasks", headers=signed_headers())
        assert r.status_code == 200
        assert any(
            x.levelno == logging.WARNING and x.name == "src.rate_limit"
            for x in caplog.records
        )
    finally:
        set_config_override(None)


async def test_redis_timeout_fails_closed(monkeypatch, fake):
    import asyncio

    async def slow_execute(self):
        await asyncio.sleep(1)
        return [1, True, 60]

    monkeypatch.setattr(FakePipeline, "execute", slow_execute)
    monkeypatch.setattr(rate_limit, "REDIS_TIMEOUT_SECONDS", 0.05)
    c = await make_client(adapter_for(fake))
    try:
        async with c:
            start = time.monotonic()
            r = await c.post("/_rl/email", headers=signed_headers())
            elapsed = time.monotonic() - start
        assert r.status_code == 503
        assert elapsed < 0.5
    finally:
        set_config_override(None)


async def test_flag_off_does_not_limit():
    adapter = SimpleNamespace(
        get_pool=AsyncMock(side_effect=redis.exceptions.ConnectionError("down"))
    )
    app = make_app(adapter)
    app.state.config.rate_limit_enabled = False
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            for _ in range(7):
                assert (await c.post("/_rl/email", headers=signed_headers())).status_code == 200
        adapter.get_pool.assert_not_called()
    finally:
        set_config_override(None)


async def test_no_bucket_without_ttl(client, fake):
    fake.store["rl:email:u:user-1"] = [5, None]
    assert (await client.post("/_rl/email", headers=signed_headers())).status_code == 429
    assert fake.store["rl:email:u:user-1"][1] > 0
    await client.post("/_rl/email", headers={"x-api-key": "sk_one"})
    await client.post("/_rl/email", headers=signed_headers("b"))
    assert all(v[1] is not None and v[1] > 0 for v in fake.store.values())


async def test_retry_after_minimum_one(monkeypatch, fake):
    async def execute(self):
        return [99, False, 0]

    monkeypatch.setattr(FakePipeline, "execute", execute)
    c = await make_client(adapter_for(fake))
    try:
        async with c:
            r = await c.post("/_rl/email", headers=signed_headers())
        assert r.status_code == 429
        assert r.headers["Retry-After"] == "1"
    finally:
        set_config_override(None)


async def test_pipeline_is_transactional(client, fake):
    assert (await client.post("/_rl/email", headers=signed_headers())).status_code == 200
    assert fake.transactions == [True]
    assert ("expire", "rl:email:u:user-1", 3600, True) in fake.pipelines[0].ops


async def test_verification_has_own_bucket(client):
    h = signed_headers()
    for _ in range(5):
        assert (await client.post("/_rl/email", headers=h)).status_code == 200
    assert (await client.post("/_rl/email", headers=h)).status_code == 429
    for group in ("verification", "password_reset"):
        for _ in range(10):
            assert (await client.post(f"/_rl/{group}", headers=h)).status_code == 200
        assert (await client.post(f"/_rl/{group}", headers=h)).status_code == 429


def test_groups_match_spec(monkeypatch):
    assert rate_limit.GROUPS == {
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
    for name in (
        "RATE_LIMIT_ENABLED",
        "RATE_LIMIT_EMAIL_PER_HOUR",
        "RATE_LIMIT_PASSWORD_RESET_PER_HOUR",
        "RATE_LIMIT_VERIFICATION_PER_HOUR",
        "RATE_LIMIT_AI_PER_MINUTE",
        "RATE_LIMIT_PUBLISH_PER_MINUTE",
        "RATE_LIMIT_TASKS_PER_MINUTE",
        "RATE_LIMIT_API_KEYS_PER_HOUR",
        "RATE_LIMIT_FOOTAGE_PER_MINUTE",
        "RATE_LIMIT_FOOTAGE_FETCH_PER_HOUR",
        "RATE_LIMIT_METRICS_PER_HOUR",
    ):
        monkeypatch.delenv(name, raising=False)
    config = Config()
    assert config.rate_limit_enabled is True
    defaults = {
        "email": 5,
        "password_reset": 10,
        "verification": 10,
        "ai": 20,
        "publish": 10,
        "tasks": 10,
        "api_keys": 5,
        "footage": 300,
        "footage_fetch": 20,
        "metrics": 30,
    }
    for group, expected in defaults.items():
        assert getattr(config, rate_limit.GROUPS[group][0]) == expected


def test_unknown_group_raises():
    with pytest.raises(ValueError):
        limit_user("bogus")


def test_cost_routes_are_wired():
    app = create_app(config=Config(), queue_adapter=SimpleNamespace())
    try:
        expected = {
            ("POST", "/billing/subscription-email"): "email",
            ("POST", "/account/password-reset-email"): "password_reset",
            ("POST", "/account/verification-email"): "verification",
            ("POST", "/account/affiliate-email"): "email",
            ("POST", "/feedback"): "email",
            ("POST", "/api-keys/"): "api_keys",
            ("POST", "/tasks/{task_id}/clips/{clip_id}/editor/ai"): "ai",
            ("GET", "/tasks/{task_id}/clips/{clip_id}/editor/broll/search"): "ai",
            ("POST", "/tasks/{task_id}/clips/{clip_id}/editor/broll/suggest"): "ai",
            ("POST", "/social/captions"): "ai",
            ("POST", "/social/posts"): "publish",
            ("POST", "/social/posts/{post_id}/retry"): "publish",
            ("POST", "/social/connections/{provider}/authorize"): "publish",
            ("POST", "/tasks/"): "tasks",
            ("POST", "/tasks/{task_id}/resume"): "tasks",
            ("POST", "/tasks/{task_id}/clips/{clip_id}/regenerate"): "tasks",
            ("POST", "/tasks/{task_id}/settings"): "tasks",
            ("POST", "/tasks/{task_id}/editor/combine"): "tasks",
            ("POST", "/social/posts/{post_id}/refresh-metrics"): "metrics",
            ("GET", "/tasks/{task_id}/clips/{clip_id}/editor/broll/footage/{video_id}/{size}"): "footage",
            ("PATCH", "/tasks/{task_id}/clips/{clip_id}"): "tasks",
            ("POST", "/tasks/{task_id}/clips/{clip_id}/split"): "tasks",
            ("POST", "/tasks/{task_id}/clips/merge"): "tasks",
            ("PATCH", "/tasks/{task_id}/clips/{clip_id}/captions"): "tasks",
            ("POST", "/tasks/{task_id}/clips/{clip_id}/editor/exports"): "tasks",
        }
        not_wired = [
            ("GET", "/tasks/"),
            ("GET", "/tasks/{task_id}/clips/{clip_id}/editor/ai"),
            ("DELETE", "/tasks/{task_id}/clips/{clip_id}"),
        ]
        for (method, path), group in expected.items():
            matches = [
                r for r in app.routes
                if getattr(r, "path", None) == path and method in getattr(r, "methods", ())
            ]
            assert matches, f"route not found: {method} {path}"
            groups = {
                getattr(d.call, "rate_limit_group", None)
                for d in matches[0].dependant.dependencies
            }
            assert group in groups, f"{method} {path} not wired to {group}"
        for method, path in not_wired:
            matches = [
                r for r in app.routes
                if getattr(r, "path", None) == path and method in getattr(r, "methods", ())
            ]
            assert matches, f"route not found: {method} {path}"
            groups = {
                getattr(d.call, "rate_limit_group", None)
                for d in matches[0].dependant.dependencies
            }
            assert groups <= {None}, f"{method} {path} must not be rate limited"
    finally:
        set_config_override(None)


def make_real_app(adapter):
    from src.database import get_db

    config = Config()
    config.backend_auth_secret = SECRET
    config.allow_unsigned_backend_auth = False
    config.rate_limit_enabled = True
    config.rate_limit_ai_per_minute = 20
    config.social_publishing_access = "off"
    app = create_app(config=config, queue_adapter=adapter)

    async def no_db():
        yield None

    app.dependency_overrides[get_db] = no_db
    return app


def down_adapter():
    return SimpleNamespace(
        get_pool=AsyncMock(side_effect=redis.exceptions.ConnectionError("down"))
    )


async def test_wired_tasks_route_fails_open(caplog):
    app = make_real_app(down_adapter())
    try:
        with caplog.at_level(logging.WARNING, logger="src.rate_limit"):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
                r = await c.post("/tasks/", json={}, headers=signed_headers("user-a"))
        assert r.status_code == 400
        assert r.json()["detail"] == "Source URL is required"
        assert any(
            x.levelno == logging.WARNING
            and "Rate limiter unavailable for group tasks" in x.getMessage()
            for x in caplog.records
        )
    finally:
        set_config_override(None)


async def test_wired_ai_route_fails_closed():
    app = make_real_app(down_adapter())
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            r = await c.post("/tasks/t/clips/c/editor/ai", json={}, headers=signed_headers("user-a"))
        assert r.status_code == 503
        assert r.json()["detail"] == RATE_LIMIT_UNAVAILABLE_DETAIL
    finally:
        set_config_override(None)


async def test_ai_limit_does_not_consume_publish(fake):
    fake.store["rl:ai:u:user-a"] = [20, 60]
    app = make_real_app(adapter_for(fake))
    h = signed_headers("user-a")
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            r1 = await c.post("/tasks/t/clips/c/editor/ai", json={}, headers=h)
            r2 = await c.post("/social/connections/youtube/authorize", json={}, headers=h)
        assert r1.status_code == 429
        assert r1.json()["detail"] == RATE_LIMIT_DETAIL
        assert r2.status_code == 403
        assert fake.store["rl:publish:u:user-a"][0] == 1
        assert fake.store["rl:ai:u:user-a"][0] == 21
    finally:
        set_config_override(None)


async def test_charge_outside_dependency(fake):
    app = make_app(adapter_for(fake))

    async def handler(request: Request):
        await rate_limit.charge(request, "footage_fetch")
        return {"ok": True}

    app.add_api_route("/_charge", handler, methods=["POST"])
    h = signed_headers("user-1")
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            for _ in range(20):
                assert (await c.post("/_charge", headers=h)).status_code == 200
            r = await c.post("/_charge", headers=h)
        assert r.status_code == 429
        assert r.json()["detail"] == RATE_LIMIT_DETAIL
        assert 1 <= int(r.headers["Retry-After"]) <= 3600
        with pytest.raises(ValueError):
            await rate_limit.charge(SimpleNamespace(), "bogus")
    finally:
        set_config_override(None)


def _patch_footage_route(monkeypatch, tmp_path, cached):
    from src.database import get_db

    async def no_db():
        yield SimpleNamespace(close=AsyncMock())

    async def fake_ensure(footage, before_fetch=None):
        if cached:
            path = tmp_path / "f.mp4"
            path.write_bytes(b"x")
            return path
        await before_fetch()
        return None

    monkeypatch.setattr("src.api.routes.editor._require_task_owner", AsyncMock())
    monkeypatch.setattr(
        "src.api.routes.editor.TaskService",
        lambda db: SimpleNamespace(
            clip_repo=SimpleNamespace(get_clip_by_id=AsyncMock(return_value={"task_id": "t"}))
        ),
    )
    monkeypatch.setattr("src.broll.ensure_footage_file", fake_ensure)
    return get_db, no_db


FOOTAGE_URL = "/tasks/t/clips/c/editor/broll/footage/5/1080x1920.mp4"


async def test_footage_cache_hit_not_charged(fake, monkeypatch, tmp_path):
    app = make_real_app(adapter_for(fake))
    get_db, no_db = _patch_footage_route(monkeypatch, tmp_path, cached=True)
    app.dependency_overrides[get_db] = no_db
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            r = await c.get(FOOTAGE_URL, headers=signed_headers("user-a"))
        assert r.status_code == 200
        assert "rl:footage_fetch:u:user-a" not in fake.store
    finally:
        set_config_override(None)


async def test_footage_cache_miss_charged(fake, monkeypatch, tmp_path):
    fake.store["rl:footage_fetch:u:user-a"] = [20, 3600]
    app = make_real_app(adapter_for(fake))
    get_db, no_db = _patch_footage_route(monkeypatch, tmp_path, cached=False)
    app.dependency_overrides[get_db] = no_db
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            r = await c.get(FOOTAGE_URL, headers=signed_headers("user-a"))
        assert r.status_code == 429
        assert r.json()["detail"] == RATE_LIMIT_DETAIL
        assert 1 <= int(r.headers["Retry-After"]) <= 3600
    finally:
        set_config_override(None)


def _iso_ago(minutes):
    from datetime import datetime, timedelta, timezone

    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat()


def _patch_metrics(monkeypatch, app, last_metrics_at):
    from src.services.social_service import SocialService

    app.state.config.social_publishing_access = "all"
    from src.config import get_config

    get_config().social_publishing_access = "all"
    refresh = AsyncMock(return_value={"id": "p1"})
    monkeypatch.setattr(
        SocialService,
        "get_post",
        AsyncMock(return_value={"id": "p1", "user_id": "user-a", "last_metrics_at": last_metrics_at}),
    )
    monkeypatch.setattr(SocialService, "refresh_post_metrics", refresh)
    return refresh


async def test_metrics_bucket_is_separate(fake, monkeypatch):
    fake.store["rl:publish:u:user-a"] = [10, 60]
    app = make_real_app(adapter_for(fake))
    _patch_metrics(monkeypatch, app, None)
    url = "/social/posts/p1/refresh-metrics"
    h = signed_headers("user-a")
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            r1 = await c.post(url, headers=h)
            assert r1.status_code == 200
            assert fake.store["rl:metrics:u:user-a"][0] == 1
            fake.store["rl:metrics:u:user-a"] = [30, 3600]
            r2 = await c.post(url, headers=h)
        assert r2.status_code == 429
        assert r2.json()["detail"] == RATE_LIMIT_DETAIL
    finally:
        set_config_override(None)


async def test_metrics_cooldown_per_post(fake, monkeypatch):
    from src.api.routes.social import METRICS_COOLDOWN_DETAIL

    url = "/social/posts/p1/refresh-metrics"
    h = signed_headers("user-a")
    try:
        app = make_real_app(adapter_for(fake))
        refresh = _patch_metrics(monkeypatch, app, _iso_ago(5))
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            r = await c.post(url, headers=h)
        assert r.status_code == 429
        assert r.json()["detail"] == METRICS_COOLDOWN_DETAIL
        assert 590 <= int(r.headers["Retry-After"]) <= 600
        refresh.assert_not_called()

        for last in (_iso_ago(16), None):
            app = make_real_app(adapter_for(fake))
            refresh = _patch_metrics(monkeypatch, app, last)
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
                r = await c.post(url, headers=h)
            assert r.status_code == 200
            refresh.assert_called_once()
    finally:
        set_config_override(None)
