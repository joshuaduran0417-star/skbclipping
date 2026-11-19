import pytest

from tests.db_guard import production_database_reason

LOCAL = {}
GITHUB = {"GITHUB_ACTIONS": "true"}


@pytest.mark.parametrize(
    "url",
    [
        "postgresql+asyncpg://supoclip:supoclip_password@127.0.0.1:5432/supoclip",
        "postgresql+asyncpg://supoclip:pw@localhost/supoclip",
        "postgresql://supoclip:pw@[::1]:5432/supoclip",
        "postgresql+asyncpg://supoclip:pw@postgres:5432/supoclip",
        "postgresql+asyncpg://supoclip:pw@supoclip-postgres:5432/any_name",
        "postgresql+asyncpg://supoclip:pw@LOCALHOST:5432/supoclip_test",
    ],
)
def test_refuses_the_local_production_postgres(url):
    reason = production_database_reason(url, LOCAL)
    assert reason is not None
    assert "production Postgres" in reason
    assert "pw" not in reason and "supoclip_password@" not in reason


@pytest.mark.parametrize(
    "url",
    [
        "postgresql+asyncpg://supoclip:pw@127.0.0.1:15432/supoclip",
        "postgresql+asyncpg://supoclip:pw@localhost:15436/supoclip",
        "postgresql+asyncpg://user:pw@db.example.internal:5432/supoclip_test",
    ],
)
def test_allows_a_throwaway_or_remote_test_database(url):
    assert production_database_reason(url, LOCAL) is None


def test_github_actions_may_use_its_disposable_service_on_5432():
    url = "postgresql+asyncpg://supoclip:supoclip_password@127.0.0.1:5432/supoclip"
    assert production_database_reason(url, GITHUB) is None


def test_ci_true_alone_is_not_enough():
    url = "postgresql+asyncpg://supoclip:supoclip_password@127.0.0.1:5432/supoclip"
    assert production_database_reason(url, {"CI": "true"}) is not None


def test_invalid_port_is_refused():
    url = "postgresql+asyncpg://supoclip:pw@127.0.0.1:notaport/supoclip"
    assert production_database_reason(url, LOCAL) == "TEST_DATABASE_URL has an invalid port"
