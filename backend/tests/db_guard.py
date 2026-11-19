"""Keep database-backed tests away from the production Postgres.

On the production host, Postgres listens on 127.0.0.1:5432 (and on
``postgres:5432`` inside the compose network) with the same credentials the
CI workflow uses, so a copied CI command used to write test users and tasks
into production. Tests now take the database only from TEST_DATABASE_URL and
refuse the local 5432 Postgres unless they run on GitHub Actions, where that
database is a disposable service container.
"""

from __future__ import annotations

from typing import Mapping, Optional
from urllib.parse import urlsplit

PRODUCTION_PORT = 5432
PRODUCTION_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "postgres", "supoclip-postgres"})


def production_database_reason(url: str, env: Mapping[str, str]) -> Optional[str]:
    """Return why ``url`` must not be used for tests, or None when it is safe."""
    if env.get("GITHUB_ACTIONS") == "true":
        return None
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    try:
        port = parts.port or PRODUCTION_PORT
    except ValueError:
        return "TEST_DATABASE_URL has an invalid port"
    if host in PRODUCTION_HOSTS and port == PRODUCTION_PORT:
        return (
            f"TEST_DATABASE_URL points at {host}:{port}, the production Postgres on this "
            "machine. Start a throwaway Postgres on another port (for example "
            "`docker run -d --rm --name supoclip-test-pg -e POSTGRES_USER=supoclip "
            "-e POSTGRES_PASSWORD=supoclip_password -e POSTGRES_DB=supoclip "
            "-p 127.0.0.1:15432:5432 postgres:15-alpine`) and set TEST_DATABASE_URL to it."
        )
    return None
