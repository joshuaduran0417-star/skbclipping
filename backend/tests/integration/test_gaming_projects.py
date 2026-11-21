"""Gaming projects CRUD behind the ``gaming`` feature flag (spec 023)."""

import hashlib
import hmac
import json
import time
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import text

from src.repositories.live_session_repository import LiveSessionRepository
from tests.fixtures.factories import create_source, create_task, create_user


LAYOUT_FIXTURES = Path(__file__).resolve().parents[3] / "shared" / "fixtures" / "gaming-layout"


def valid_layout_config() -> dict:
    """Complete ``GamingLayoutConfig`` taken from the shared geometry fixtures."""
    fixture = json.loads((LAYOUT_FIXTURES / "default-split-webcam-corner.json").read_text())
    return fixture["config"]


def headers_for(user_id: str, **extra: str) -> dict[str, str]:
    timestamp = str(int(time.time()))
    signature = hmac.new(
        b"test-backend-auth-secret",
        f"{user_id}:{timestamp}".encode(),
        hashlib.sha256,
    ).hexdigest()
    return {
        "x-supoclip-user-id": user_id,
        "x-supoclip-ts": timestamp,
        "x-supoclip-signature": signature,
        **extra,
    }


async def _json_request(client, method: str, url: str, headers: dict, body=None):
    kwargs = {"headers": {**headers, "content-type": "application/json"}}
    if body is not None:
        kwargs["content"] = json.dumps(body)
    return await client.request(method, url, **kwargs)


async def _create_project(client, headers: dict, **body):
    return await _json_request(client, "POST", "/gaming/projects", headers, body)


async def _make_task(db_session, user_id: str) -> dict:
    source = await create_source(db_session)
    return await create_task(db_session, user_id=user_id, source_id=source["id"])


FLAG_OFF_ENDPOINTS = [
    ("POST", "/gaming/projects", {}),
    ("GET", "/gaming/projects", None),
    ("GET", "/gaming/projects/{project_id}", None),
    ("PATCH", "/gaming/projects/{project_id}", {"game_title": "Celeste"}),
    ("DELETE", "/gaming/projects/{project_id}", None),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("method,url,body", FLAG_OFF_ENDPOINTS)
async def test_flag_off_returns_403_before_parsing(
    client, db_session, feature_flag, method, url, body
):
    user_id = str(uuid4())
    await create_user(db_session, user_id=user_id)
    # The shared dev DB may have gaming enabled on web; force it off here.
    await feature_flag("gaming", web_enabled=False, ios_enabled=False)

    response = await _json_request(
        client, method, url.format(project_id=uuid4()), headers_for(user_id), body
    )

    assert response.status_code == 403, response.text
    assert response.json()["detail"] == "Gaming module is not available"


@pytest.mark.asyncio
async def test_full_project_lifecycle(client, db_session, feature_flag):
    await feature_flag("gaming", web_enabled=True)
    user_id = str(uuid4())
    await create_user(db_session, user_id=user_id)
    task = await _make_task(db_session, user_id)
    headers = headers_for(user_id)

    created = await _create_project(client, headers, task_id=task["id"])
    assert created.status_code == 201, created.text
    project = created.json()
    assert project["status"] == "pending"
    assert project["config"] == {}
    assert project["detection"] == {}
    assert project["task_id"] == task["id"]
    assert project["live_session_id"] is None
    assert project["game_title"] is None
    assert project["game_confidence"] is None

    listed = await client.get("/gaming/projects", headers=headers)
    assert listed.status_code == 200, listed.text
    assert [item["id"] for item in listed.json()["projects"]] == [project["id"]]

    fetched = await client.get(f"/gaming/projects/{project['id']}", headers=headers)
    assert fetched.status_code == 200, fetched.text
    assert fetched.json()["id"] == project["id"]

    patched = await _json_request(
        client,
        "PATCH",
        f"/gaming/projects/{project['id']}",
        headers,
        {"config": valid_layout_config(), "game_title": "Celeste", "game_confidence": 87},
    )
    assert patched.status_code == 200, patched.text
    body = patched.json()
    assert body["config"] == valid_layout_config()
    assert body["game_title"] == "Celeste"
    assert body["game_confidence"] == 87
    assert body["status"] == "pending"

    refetched = await client.get(f"/gaming/projects/{project['id']}", headers=headers)
    assert refetched.json()["config"] == valid_layout_config()
    assert refetched.json()["game_title"] == "Celeste"
    assert refetched.json()["game_confidence"] == 87

    # Explicit null clears the nullable metadata fields.
    cleared = await _json_request(
        client,
        "PATCH",
        f"/gaming/projects/{project['id']}",
        headers,
        {"game_title": None, "game_confidence": None},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["game_title"] is None
    assert cleared.json()["game_confidence"] is None

    deleted = await client.delete(f"/gaming/projects/{project['id']}", headers=headers)
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {"deleted": True}

    gone = await client.get(f"/gaming/projects/{project['id']}", headers=headers)
    assert gone.status_code == 404
    assert gone.json()["detail"] == "Gaming project not found"


@pytest.mark.asyncio
async def test_create_requires_exactly_one_source(client, db_session, feature_flag):
    await feature_flag("gaming", web_enabled=True)
    user_id = str(uuid4())
    await create_user(db_session, user_id=user_id)
    headers = headers_for(user_id)

    both = await _create_project(
        client,
        headers,
        task_id=str(uuid4()),
        live_session_id=uuid4().hex,
    )
    assert both.status_code == 422, both.text

    neither = await _create_project(client, headers)
    assert neither.status_code == 422, neither.text

    listed = await client.get("/gaming/projects", headers=headers)
    assert listed.json()["projects"] == []


@pytest.mark.asyncio
async def test_patch_validation(client, db_session, feature_flag):
    await feature_flag("gaming", web_enabled=True)
    user_id = str(uuid4())
    await create_user(db_session, user_id=user_id)
    task = await _make_task(db_session, user_id)
    headers = headers_for(user_id)
    project = (await _create_project(client, headers, task_id=task["id"])).json()

    for body in (
        {},
        {"game_confidence": 101},
        {"game_confidence": -1},
        {"config": ["not", "a", "dict"]},
        {"config": "layout"},
        {"game_title": "x" * 121},
    ):
        response = await _json_request(
            client, "PATCH", f"/gaming/projects/{project['id']}", headers, body
        )
        assert response.status_code == 422, (body, response.text)

    # ``status`` is not a model field: it is ignored, and alone it is a 422.
    alone = await _json_request(
        client, "PATCH", f"/gaming/projects/{project['id']}", headers, {"status": "detected"}
    )
    assert alone.status_code == 422, alone.text

    mixed = await _json_request(
        client,
        "PATCH",
        f"/gaming/projects/{project['id']}",
        headers,
        {"status": "detected", "game_title": "Hollow Knight"},
    )
    assert mixed.status_code == 200, mixed.text
    assert mixed.json()["status"] == "pending"
    assert mixed.json()["game_title"] == "Hollow Knight"


@pytest.mark.asyncio
async def test_patch_config_is_validated_with_the_layout_model(
    client, db_session, feature_flag
):
    await feature_flag("gaming", web_enabled=True)
    user_id = str(uuid4())
    await create_user(db_session, user_id=user_id)
    task = await _make_task(db_session, user_id)
    headers = headers_for(user_id)
    project = (await _create_project(client, headers, task_id=task["id"])).json()
    url = f"/gaming/projects/{project['id']}"

    def with_changes(**changes) -> dict:
        config = valid_layout_config()
        config.update(changes)
        return config

    for config in (
        with_changes(layout="pip"),
        with_changes(schema_version=2),
        with_changes(camera_zoom=1.6),
        with_changes(camera_zoom=2),
        with_changes(camera_rect={"x": 1.2, "y": 0, "width": 0.3, "height": 0.2}),
        with_changes(camera_rect={"x": 0.8, "y": 0, "width": 0.3, "height": 0.2}),
        None,
    ):
        response = await _json_request(client, "PATCH", url, headers, {"config": config})
        assert response.status_code == 422, (config, response.text)

    # A bad config next to a valid game_title is still rejected as a whole.
    mixed = await _json_request(
        client,
        "PATCH",
        url,
        headers,
        {"config": with_changes(camera_zoom=2), "game_title": "Celeste"},
    )
    assert mixed.status_code == 422, mixed.text

    untouched = await client.get(url, headers=headers)
    assert untouched.json()["config"] == {}
    assert untouched.json()["game_title"] is None

    valid = await _json_request(
        client, "PATCH", url, headers, {"config": valid_layout_config()}
    )
    assert valid.status_code == 200, valid.text
    assert valid.json()["config"] == valid_layout_config()
    fetched = await client.get(url, headers=headers)
    assert fetched.json()["config"] == valid_layout_config()


@pytest.mark.asyncio
async def test_source_must_exist_and_belong_to_the_user(
    client, db_session, feature_flag
):
    await feature_flag("gaming", web_enabled=True)
    user_id = str(uuid4())
    other_user_id = str(uuid4())
    await create_user(db_session, user_id=user_id)
    await create_user(db_session, user_id=other_user_id)
    headers = headers_for(user_id)

    missing = await _create_project(client, headers, task_id=str(uuid4()))
    assert missing.status_code == 404, missing.text
    assert missing.json()["detail"] == "Source not found"

    foreign_task = await _make_task(db_session, other_user_id)
    foreign = await _create_project(client, headers, task_id=foreign_task["id"])
    assert foreign.status_code == 404, foreign.text
    assert foreign.json()["detail"] == "Source not found"

    session_row = await LiveSessionRepository().create(
        db_session,
        user_id=user_id,
        url="https://www.twitch.tv/somechannel",
        source_type="twitch",
        interval_seconds=300,
        clips_per_interval=2,
        clip_length="auto",
    )
    created = await _create_project(client, headers, live_session_id=session_row["id"])
    assert created.status_code == 201, created.text
    project = created.json()
    assert project["live_session_id"] == session_row["id"]
    assert project["task_id"] is None


@pytest.mark.asyncio
async def test_projects_are_isolated_per_user(client, db_session, feature_flag):
    await feature_flag("gaming", web_enabled=True)
    user_id = str(uuid4())
    other_user_id = str(uuid4())
    await create_user(db_session, user_id=user_id)
    await create_user(db_session, user_id=other_user_id)
    task = await _make_task(db_session, user_id)
    headers = headers_for(user_id)
    other_headers = headers_for(other_user_id)

    project = (await _create_project(client, headers, task_id=task["id"])).json()
    url = f"/gaming/projects/{project['id']}"

    listed = await client.get("/gaming/projects", headers=other_headers)
    assert listed.json()["projects"] == []

    for method, body in (
        ("GET", None),
        ("PATCH", {"game_title": "Hijack"}),
        ("DELETE", None),
    ):
        response = await _json_request(client, method, url, other_headers, body)
        assert response.status_code == 404, (method, response.text)
        assert response.json()["detail"] == "Gaming project not found"

    # Same 404 as a project that does not exist at all.
    missing = await client.get(f"/gaming/projects/{uuid4()}", headers=other_headers)
    assert missing.status_code == 404
    assert missing.json()["detail"] == "Gaming project not found"

    # The owner's project is untouched.
    still_there = await client.get(url, headers=headers)
    assert still_there.status_code == 200
    assert still_there.json()["game_title"] is None


@pytest.mark.asyncio
async def test_deleting_the_source_task_cascades(client, db_session, feature_flag):
    await feature_flag("gaming", web_enabled=True)
    user_id = str(uuid4())
    await create_user(db_session, user_id=user_id)
    task = await _make_task(db_session, user_id)
    headers = headers_for(user_id)

    project = (await _create_project(client, headers, task_id=task["id"])).json()

    await db_session.execute(
        text("DELETE FROM tasks WHERE id = :id"), {"id": task["id"]}
    )
    await db_session.commit()

    gone = await client.get(f"/gaming/projects/{project['id']}", headers=headers)
    assert gone.status_code == 404
    assert gone.json()["detail"] == "Gaming project not found"
