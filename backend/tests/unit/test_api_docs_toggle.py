from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

from src.config import Config, set_config_override
from src.main import create_app


@pytest.fixture(autouse=True)
def _reset_config_override():
    # create_app(config=...) stores a global config override; clear it so it
    # does not leak into other tests (e.g. apify downloader reads get_config()).
    yield
    set_config_override(None)


async def _get(paths):
    adapter = SimpleNamespace(get_pool=AsyncMock())
    app = create_app(config=Config(), queue_adapter=adapter)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        return {p: await client.get(p) for p in paths}


async def test_docs_disabled(monkeypatch):
    monkeypatch.setenv("ENABLE_API_DOCS", "false")
    responses = await _get(["/docs", "/redoc", "/openapi.json", "/"])
    assert responses["/docs"].status_code == 404
    assert responses["/redoc"].status_code == 404
    assert responses["/openapi.json"].status_code == 404
    assert responses["/"].status_code == 200
    assert "docs" not in responses["/"].json()


async def test_docs_enabled_by_default(monkeypatch):
    monkeypatch.delenv("ENABLE_API_DOCS", raising=False)
    responses = await _get(["/docs", "/redoc", "/openapi.json", "/"])
    assert responses["/docs"].status_code == 200
    assert responses["/redoc"].status_code == 200
    assert responses["/openapi.json"].status_code == 200
    assert responses["/"].json()["docs"] == "/docs"
