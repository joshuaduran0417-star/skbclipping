"""Conservative facecam suggestions for uploaded Gaming sources."""

from __future__ import annotations

import logging
import math
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import cv2

from ..media.face_detection import YuNetFaceDetector

logger = logging.getLogger(__name__)

SAMPLE_COUNT = 10
MIN_FACE_SCORE = 0.65
MIN_STABLE_SAMPLES = 3
Face = Tuple[float, float, float, float, float]


def _normalized_face(box: Face, frame_width: int, frame_height: int) -> Optional[dict]:
    x, y, width, height, confidence = box
    if (
        confidence < MIN_FACE_SCORE
        or width < frame_width * 0.018
        or height < frame_height * 0.035
        or width > frame_width * 0.3
        or height > frame_height * 0.4
    ):
        return None
    return {
        "x": max(0.0, x / frame_width),
        "y": max(0.0, y / frame_height),
        "width": min(1.0, width / frame_width),
        "height": min(1.0, height / frame_height),
        "confidence": confidence,
    }


def _same_face(cluster: List[dict], candidate: dict) -> bool:
    previous = cluster[-1]
    center_x = candidate["x"] + candidate["width"] / 2
    center_y = candidate["y"] + candidate["height"] / 2
    previous_x = previous["x"] + previous["width"] / 2
    previous_y = previous["y"] + previous["height"] / 2
    return (
        math.hypot(center_x - previous_x, center_y - previous_y) <= 0.16
        and candidate["width"] / previous["width"] <= 2.2
        and previous["width"] / candidate["width"] <= 2.2
        and candidate["height"] / previous["height"] <= 2.2
        and previous["height"] / candidate["height"] <= 2.2
    )


def _suggest_camera_region(frames: List[List[dict]], sampled_frames: int) -> Optional[dict]:
    clusters: List[List[dict]] = []
    for frame_index, faces in enumerate(frames):
        for face in faces:
            face["frame_index"] = frame_index
            match = next(
                (cluster for cluster in clusters if _same_face(cluster, face)),
                None,
            )
            if match is None:
                clusters.append([face])
            elif match[-1]["frame_index"] != frame_index:
                match.append(face)

    minimum_frames = min(
        sampled_frames, max(MIN_STABLE_SAMPLES, math.ceil(sampled_frames * 0.3))
    )

    def is_compact(cluster: List[dict]) -> bool:
        centers = [
            (face["x"] + face["width"] / 2, face["y"] + face["height"] / 2)
            for face in cluster
        ]
        center_x = sum(x for x, _ in centers) / len(centers)
        center_y = sum(y for _, y in centers) / len(centers)
        return all(math.hypot(x - center_x, y - center_y) <= 0.12 for x, y in centers)

    stable_clusters = [
        cluster
        for cluster in clusters
        if len({face["frame_index"] for face in cluster}) >= minimum_frames
        and is_compact(cluster)
    ]
    if not stable_clusters:
        return None

    def rank(cluster: List[dict]) -> float:
        stable_ratio = len({face["frame_index"] for face in cluster}) / max(
            sampled_frames, 1
        )
        confidence = sum(face["confidence"] for face in cluster) / len(cluster)
        center_x = sum(face["x"] + face["width"] / 2 for face in cluster) / len(cluster)
        center_y = sum(face["y"] + face["height"] / 2 for face in cluster) / len(cluster)
        edge_distance = min(center_x, center_y, 1 - center_x, 1 - center_y)
        return stable_ratio * 0.65 + confidence * 0.25 + max(
            0.0, 0.25 - edge_distance
        ) * 0.4

    selected = max(stable_clusters, key=rank)
    center_x = sum(face["x"] + face["width"] / 2 for face in selected) / len(selected)
    center_y = sum(face["y"] + face["height"] / 2 for face in selected) / len(selected)
    face_width = max(face["width"] for face in selected)
    face_height = max(face["height"] for face in selected)
    region_width = min(0.48, max(0.24, face_width * 3.2))
    region_height = min(0.48, max(0.22, face_height * 2.8))
    x = min(max(center_x - region_width / 2, 0.0), 1.0 - region_width)
    y = min(max(center_y - region_height / 2, 0.0), 1.0 - region_height)
    return {
        "rect": {
            "x": round(x, 4),
            "y": round(y, 4),
            "width": round(region_width, 4),
            "height": round(region_height, 4),
        },
        "confidence": round(
            sum(face["confidence"] for face in selected) / len(selected), 3
        ),
        "stable_frames": len({face["frame_index"] for face in selected}),
    }


def detect_gaming_regions(video_path: Path) -> dict:
    """Suggest a stable facecam region; gameplay always remains a user choice."""
    try:
        detector = YuNetFaceDetector()
    except Exception as exc:
        logger.warning(
            "YuNet is unavailable for Gaming detection (%s)", type(exc).__name__
        )
        return {
            "status": "needs_manual",
            "detection": {
                "schema_version": 1,
                "sampled_frames": 0,
                "camera": {"status": "unavailable", "rect": None},
                "gameplay": {"status": "manual", "rect": None},
                "reason": "face_detector_unavailable",
                "review_required": True,
            },
        }

    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        detector.close()
        raise RuntimeError("Gaming source could not be opened for face detection")

    faces_by_frame: List[List[dict]] = []
    try:
        frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if frame_count > 0:
            last_frame = max(0, frame_count - 1)
            sample_indices = sorted(
                {
                    round(
                        last_frame
                        * (0.05 + 0.9 * index / max(SAMPLE_COUNT - 1, 1))
                    )
                    for index in range(SAMPLE_COUNT)
                }
            )
            for frame_index in sample_indices:
                capture.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
                ok, frame = capture.read()
                if not ok or frame is None:
                    continue
                height, width = frame.shape[:2]
                detected = []
                try:
                    detected = [
                        normalized
                        for box in detector.detect(frame)
                        if (
                            normalized := _normalized_face(box, width, height)
                        )
                        is not None
                    ]
                except Exception:
                    logger.warning("YuNet failed on a Gaming sample frame", exc_info=True)
                faces_by_frame.append(detected)
        else:
            for _ in range(SAMPLE_COUNT):
                ok, frame = capture.read()
                if not ok or frame is None:
                    break
                height, width = frame.shape[:2]
                try:
                    faces_by_frame.append(
                        [
                            normalized
                            for box in detector.detect(frame)
                            if (
                                normalized := _normalized_face(box, width, height)
                            )
                            is not None
                        ]
                    )
                except Exception:
                    logger.warning("YuNet failed on a Gaming sample frame", exc_info=True)
                    faces_by_frame.append([])
    finally:
        capture.release()
        detector.close()

    sampled_frames = len(faces_by_frame)
    camera = _suggest_camera_region(faces_by_frame, sampled_frames)
    status = "detected" if camera else "needs_manual"
    return {
        "status": status,
        "detection": {
            "schema_version": 1,
            "sampled_frames": sampled_frames,
            "camera": (
                {
                    "status": "suggested",
                    "rect": camera["rect"],
                    "confidence": camera["confidence"],
                    "stable_frames": camera["stable_frames"],
                }
                if camera
                else {"status": "not_found", "rect": None}
            ),
            "gameplay": {"status": "manual", "rect": None},
            "reason": None if camera else "no_stable_facecam",
            "review_required": True,
        },
    }
