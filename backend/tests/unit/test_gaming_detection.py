from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import cv2
import numpy as np
import pytest
from fastapi import HTTPException
from starlette.requests import Request

from src.api.routes import gaming
from src.gaming import detection


class _Capture:
    def __init__(self, _path: str, *, frame_count: int = 20, opened: bool = True):
        self.frame_count = frame_count
        self.opened = opened

    def isOpened(self):
        return self.opened

    def get(self, property_id):
        if property_id == cv2.CAP_PROP_FRAME_COUNT:
            return self.frame_count
        return 0

    def set(self, _property_id, _value):
        return True

    def read(self):
        return True, np.zeros((480, 640, 3), dtype=np.uint8)

    def release(self):
        pass


class _Detector:
    def __init__(self, result):
        self.result = result
        self.calls = 0

    def detect(self, _frame):
        self.calls += 1
        return self.result(self.calls) if callable(self.result) else self.result

    def close(self):
        pass


def test_detection_suggests_only_a_stable_facecam_and_keeps_gameplay_manual(monkeypatch):
    detector = _Detector([(220, 100, 80, 105, 0.92)])
    monkeypatch.setattr(detection.cv2, "VideoCapture", _Capture)
    monkeypatch.setattr(detection, "YuNetFaceDetector", lambda: detector)

    result = detection.detect_gaming_regions(Path("source.mp4"))

    assert result["status"] == "detected"
    assert result["detection"]["camera"]["status"] == "suggested"
    assert result["detection"]["camera"]["confidence"] == 0.92
    assert result["detection"]["camera"]["stable_frames"] == 10
    assert result["detection"]["gameplay"] == {"status": "manual", "rect": None}
    assert result["detection"]["review_required"] is True


def test_detection_does_not_suggest_a_face_that_moves_between_regions(monkeypatch):
    detector = _Detector(
        lambda count: [(min(count * 60, 580), 100, 40, 50, 0.9)]
    )
    monkeypatch.setattr(detection.cv2, "VideoCapture", _Capture)
    monkeypatch.setattr(detection, "YuNetFaceDetector", lambda: detector)

    result = detection.detect_gaming_regions(Path("source.mp4"))

    assert result["status"] == "needs_manual"
    assert result["detection"]["camera"] == {"status": "not_found", "rect": None}
    assert result["detection"]["reason"] == "no_stable_facecam"


def test_detection_reports_unavailable_detector_for_manual_fallback(monkeypatch):
    def unavailable():
        raise FileNotFoundError()

    monkeypatch.setattr(detection, "YuNetFaceDetector", unavailable)

    result = detection.detect_gaming_regions(Path("source.mp4"))

    assert result["status"] == "needs_manual"
    assert result["detection"]["reason"] == "face_detector_unavailable"
    assert result["detection"]["gameplay"]["status"] == "manual"


def _request_with_queue(queue) -> Request:
    request = Request(
        {
            "type": "http",
            "method": "POST",
            "scheme": "http",
            "path": "/gaming/projects/project-1/detect",
            "query_string": b"",
            "headers": [],
            "server": ("testserver", 80),
            "client": ("127.0.0.1", 1234),
            "http_version": "1.1",
            "app": SimpleNamespace(state=SimpleNamespace(queue_adapter=queue)),
        }
    )
    return request


@pytest.mark.asyncio
async def test_detection_endpoint_queues_only_owned_uploaded_project(monkeypatch):
    queue = SimpleNamespace(enqueue_job=AsyncMock(return_value="job-1"))
    project = {
        "id": "project-1",
        "task_id": "source-task",
        "status": "detecting",
        "detection": {"state": "detecting"},
    }
    monkeypatch.setattr(gaming, "get_authenticated_user_id", lambda *_: "owner")
    monkeypatch.setattr(gaming, "_require_gaming", AsyncMock())
    monkeypatch.setattr(
        gaming.GamingProjectRepository, "get", AsyncMock(return_value=project)
    )
    monkeypatch.setattr(
        gaming.GamingProjectRepository,
        "begin_detection",
        AsyncMock(return_value=project),
    )
    monkeypatch.setattr(
        gaming.TaskRepository,
        "get_task_by_id",
        AsyncMock(
            return_value={
                "id": "source-task",
                "user_id": "owner",
                "source_url": "upload://owned.mp4",
            }
        ),
    )

    response = await gaming.detect_gaming_project_regions(
        "project-1", _request_with_queue(queue), db=AsyncMock()
    )

    assert response["status"] == "detecting"
    queue.enqueue_job.assert_awaited_once()
    assert queue.enqueue_job.await_args.args == (
        "detect_gaming_regions",
        "project-1",
        "owner",
    )


@pytest.mark.asyncio
async def test_detection_endpoint_surfaces_worker_unavailability(monkeypatch):
    queue = SimpleNamespace(enqueue_job=AsyncMock(side_effect=RuntimeError("redis down")))
    project = {"id": "project-1", "task_id": "source-task", "status": "detecting"}
    update_detection = AsyncMock()
    monkeypatch.setattr(gaming, "get_authenticated_user_id", lambda *_: "owner")
    monkeypatch.setattr(gaming, "_require_gaming", AsyncMock())
    monkeypatch.setattr(
        gaming.GamingProjectRepository, "get", AsyncMock(return_value=project)
    )
    monkeypatch.setattr(
        gaming.GamingProjectRepository,
        "begin_detection",
        AsyncMock(return_value=project),
    )
    monkeypatch.setattr(gaming.GamingProjectRepository, "update_detection", update_detection)
    monkeypatch.setattr(
        gaming.TaskRepository,
        "get_task_by_id",
        AsyncMock(
            return_value={
                "id": "source-task",
                "user_id": "owner",
                "source_url": "upload://owned.mp4",
            }
        ),
    )

    with pytest.raises(HTTPException) as exc:
        await gaming.detect_gaming_project_regions(
            "project-1", _request_with_queue(queue), db=AsyncMock()
        )

    assert exc.value.status_code == 503
    update_detection.assert_awaited_once()
    assert update_detection.await_args.kwargs["status"] == "error"
