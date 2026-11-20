"""Pure layout measurement for Gaming: facecam / gameplay rectangles from frames.

Takes already-sampled frames (numpy arrays) and the faces already detected on
each of them, classifies the layout and returns normalised rectangles only when
the confidence reaches ``DETECTED_CONFIDENCE``. No video IO, network or DB.
All thresholds are PROVISIONAL until validated on real clips (spec 028, S3).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal, Sequence

import cv2
import numpy as np

# (x, y, w, h, score) in frame px, same format as ``YuNetFaceDetector.detect``.
FaceBox = tuple[float, float, float, float, float]

MIN_FRAMES = 4
MAX_FRAME_WIDTH = 960
MIN_FACE_SCORE = 0.65
FACE_CLUSTER_RADIUS = 0.05
MIN_FACE_RATIO = 0.5

BORDER_INNER = 0.75
BORDER_OUTER = 4.0
MIN_PEAK = 10.0
PEAK_RATIO = 2.5
MAX_OVERLAY_AREA = 0.5

SPLIT_SEGMENTS = 10
SPLIT_MIN_SEGMENTS = 9
SPLIT_MIN = 0.15
SPLIT_MAX = 0.85

MIN_MOTION_RATIO = 1.5
MOTION_FLOOR = 1.0

DETECTED_CONFIDENCE = 0.75

_MIN_PEAK_WINDOW = 4


@dataclass(frozen=True)
class LayoutMeasurement:
    status: Literal["detected", "needs_manual"]
    layout_type: Literal["overlay", "stacked", "side", "none", "ambiguous"]
    camera_rect: dict | None
    gameplay_rect: dict | None
    confidence: float
    evidence: dict[str, float]
    reason: str | None

    def to_dict(self) -> dict:
        return {
            "status": self.status,
            "layout_type": self.layout_type,
            "camera_rect": self.camera_rect,
            "gameplay_rect": self.gameplay_rect,
            "confidence": self.confidence,
            "evidence": dict(self.evidence),
            "reason": self.reason,
        }


@dataclass(frozen=True)
class _Candidate:
    layout_type: str
    rect_px: tuple[int, int, int, int]  # camera L, T, R, B
    gameplay_full: bool
    gameplay_px: tuple[int, int, int, int] | None
    confidence: float
    agreement: float
    contrast: float
    motion_ratio: float
    measured: int


def _evidence(
    n: int,
    face_frames: int = 0,
    face_ratio: float = 0.0,
    candidates: int = 0,
    candidate: _Candidate | None = None,
) -> dict[str, float]:
    return {
        "frames": round(float(n), 4),
        "face_frames": round(float(face_frames), 4),
        "face_ratio": round(float(face_ratio), 4),
        "candidates": round(float(candidates), 4),
        "border_agreement": round(candidate.agreement, 4) if candidate else 0.0,
        "contrast": round(candidate.contrast, 4) if candidate else 0.0,
        "motion_ratio": round(candidate.motion_ratio, 4) if candidate else 0.0,
        "measured_borders": float(candidate.measured) if candidate else 0.0,
    }


def _manual(
    layout_type: str, reason: str, evidence: dict[str, float], confidence: float = 0.0
) -> LayoutMeasurement:
    return LayoutMeasurement(
        status="needs_manual",
        layout_type=layout_type,  # type: ignore[arg-type]
        camera_rect=None,
        gameplay_rect=None,
        confidence=round(confidence, 3),
        evidence=evidence,
        reason=reason,
    )


def _to_gray_stack(frames: Sequence[np.ndarray]) -> np.ndarray:
    grays = []
    for frame in frames:
        if frame.ndim == 3:
            frame = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        grays.append(frame.astype(np.float32))
    return np.stack(grays)


def _validate(frames: Sequence[np.ndarray], faces: Sequence[Sequence[FaceBox]]) -> None:
    if len(faces) != len(frames):
        raise ValueError("faces must have one entry per frame")
    shape = None
    for frame in frames:
        if not isinstance(frame, np.ndarray) or frame.dtype != np.uint8:
            raise ValueError("frames must be uint8 numpy arrays")
        if frame.ndim == 3:
            if frame.shape[2] != 3:
                raise ValueError("color frames must have 3 channels")
        elif frame.ndim != 2:
            raise ValueError("frames must be 2D or 3D")
        if shape is None:
            shape = frame.shape
        elif frame.shape != shape:
            raise ValueError("frames must all have the same size")
        if frame.shape[1] > MAX_FRAME_WIDTH:
            raise ValueError(f"frame width exceeds {MAX_FRAME_WIDTH}")


def _distance(a: FaceBox, b: FaceBox, width: int, height: int) -> float:
    acx, acy = a[0] + a[2] / 2, a[1] + a[3] / 2
    bcx, bcy = b[0] + b[2] / 2, b[1] + b[3] / 2
    return math.hypot((acx - bcx) / width, (acy - bcy) / height)


def _cluster(
    anchor: FaceBox, valid: list[list[FaceBox]], width: int, height: int
) -> tuple[list[FaceBox], float]:
    members: list[FaceBox] = []
    for frame_faces in valid:
        best = None
        best_d = None
        for face in frame_faces:
            d = _distance(anchor, face, width, height)
            if d <= FACE_CLUSTER_RADIUS and (best_d is None or d < best_d):
                best, best_d = face, d
        if best is not None:
            members.append(best)
    mean_score = float(np.mean([m[4] for m in members])) if members else 0.0
    return members, mean_score


def _profile(
    gray: np.ndarray, vertical: bool, lo: int, hi: int, segments: int
) -> tuple[np.ndarray, np.ndarray] | None:
    """Return (seg_t, M) for edges along one axis; band is [lo, hi) on the other."""
    arr = gray.transpose(0, 2, 1) if vertical else gray
    band_len = arr.shape[2]
    lo, hi = max(0, lo), min(band_len, hi)
    if hi - lo < segments or arr.shape[1] < 2:
        return None
    diff = arr[:, 1:, lo:hi] - arr[:, :-1, lo:hi]
    chunks = np.array_split(diff, segments, axis=2)
    seg_t = np.stack([np.abs(c.mean(axis=2)) for c in chunks], axis=2)
    return seg_t, np.median(seg_t, axis=0)


def _tol(dim: int) -> int:
    return max(2, round(0.01 * dim))


def _peak(
    seg_t: np.ndarray, m: np.ndarray, a: int, e: int, dim: int
) -> tuple[int, float, float] | None:
    a, e = max(0, a), min(m.shape[0], e)
    if e - a < _MIN_PEAK_WINDOW:
        return None
    col = m[:, 0]
    window = col[a:e]
    t = max(MIN_PEAK, PEAK_RATIO * float(np.median(window)))
    y = int(np.argmax(window)) + a
    if col[y] < t:
        return None
    b = y + 1
    contrast = min(1.0, float(col[y]) / (2 * t))
    tol = _tol(dim)
    lo = max(0, b - 1 - tol)
    hits = seg_t[:, lo : b + tol, 0].max(axis=1) >= t
    return b, contrast, float(hits.mean())


def _motion_map(gray: np.ndarray) -> np.ndarray:
    return np.abs(gray[1:] - gray[:-1]).mean(axis=0, dtype=np.float64)


def _region_mean(md: np.ndarray, rect: tuple[int, int, int, int]) -> float:
    left, top, right, bottom = rect
    return float(md[top:bottom, left:right].mean())


def _overlay(
    gray: np.ndarray, md: np.ndarray, ref: tuple[float, float, float, float], face_ratio: float
) -> _Candidate | None:
    n, height, width = gray.shape
    fx, fy, fw, fh = ref
    cx, cy = fx + fw / 2, fy + fh / 2

    vert = _profile(gray, True, math.floor(fy), math.ceil(fy + fh), 1)
    horiz = _profile(gray, False, math.floor(fx), math.ceil(fx + fw), 1)

    def side(profile, centre, size, dim, positive: bool):
        """Return (border or None-for-frame-edge, contrast, agreement) or False."""
        if positive:
            lo_f, hi_f = centre + BORDER_INNER * size, centre + BORDER_OUTER * size
        else:
            lo_f, hi_f = centre - BORDER_OUTER * size, centre - BORDER_INNER * size
        found = None
        if profile is not None:
            found = _peak(profile[0], profile[1], math.floor(lo_f), math.ceil(hi_f), dim)
        if found is not None:
            return found
        outer = centre + BORDER_OUTER * size if positive else centre - BORDER_OUTER * size
        if (positive and outer >= dim) or (not positive and outer <= 0):
            return (0 if not positive else dim), None, None
        return False

    left = side(vert, cx, fw, width, False)
    right = side(vert, cx, fw, width, True)
    top = side(horiz, cy, fh, height, False)
    bottom = side(horiz, cy, fh, height, True)
    sides = (left, right, top, bottom)
    if any(s is False for s in sides):
        return None
    measured = [s for s in sides if s[1] is not None]
    if not (left[1] is not None or right[1] is not None):
        return None
    if not (top[1] is not None or bottom[1] is not None):
        return None

    rect = (int(left[0]), int(top[0]), int(right[0]), int(bottom[0]))
    area = (rect[2] - rect[0]) * (rect[3] - rect[1]) / (width * height)
    if rect[2] <= rect[0] or rect[3] <= rect[1] or area > MAX_OVERLAY_AREA:
        return None
    inside = _region_mean(md, rect)
    total = md.size
    inside_n = (rect[2] - rect[0]) * (rect[3] - rect[1])
    if total - inside_n <= 0:
        return None
    outside = (float(md.sum()) - float(md[rect[1] : rect[3], rect[0] : rect[2]].sum())) / (
        total - inside_n
    )
    motion_ratio = outside / max(inside, MOTION_FLOOR)
    if motion_ratio < MIN_MOTION_RATIO:
        return None

    agreement = min(s[2] for s in measured)
    contrast = min(s[1] for s in measured)
    return _Candidate(
        layout_type="overlay",
        rect_px=rect,
        gameplay_full=True,
        gameplay_px=None,
        confidence=min(face_ratio, agreement, contrast),
        agreement=agreement,
        contrast=contrast,
        motion_ratio=motion_ratio,
        measured=len(measured),
    )


def _split(
    gray: np.ndarray,
    md: np.ndarray,
    ref: tuple[float, float, float, float],
    face_ratio: float,
    vertical: bool,
) -> _Candidate | None:
    n, height, width = gray.shape
    fx, fy, fw, fh = ref
    dim = width if vertical else height
    other = height if vertical else width
    profile = _profile(gray, vertical, 0, other, SPLIT_SEGMENTS)
    if profile is None:
        return None
    seg_t, m = profile
    a, e = max(0, math.floor(SPLIT_MIN * dim)), min(m.shape[0], math.ceil(SPLIT_MAX * dim))
    if e - a < 1:
        return None
    window = m[a:e]
    t_s = np.maximum(MIN_PEAK, PEAK_RATIO * np.median(window, axis=0))
    crossing = np.nonzero((window >= t_s).sum(axis=1) >= SPLIT_MIN_SEGMENTS)[0]
    if crossing.size == 0:
        return None
    y = int(crossing[int(np.argmax(window[crossing].mean(axis=1)))]) + a
    b = y + 1

    start, size = (fx, fw) if vertical else (fy, fh)
    if start + size <= b:
        camera_first = True
    elif start >= b:
        camera_first = False
    else:
        return None

    if vertical:
        first, second = (0, 0, b, height), (b, 0, width, height)
    else:
        first, second = (0, 0, width, b), (0, b, width, height)
    cam_rect, game_rect = (first, second) if camera_first else (second, first)
    motion_ratio = _region_mean(md, game_rect) / max(_region_mean(md, cam_rect), MOTION_FLOOR)
    if motion_ratio < MIN_MOTION_RATIO:
        return None

    contrast = min(1.0, float(m[b - 1].mean()) / (2 * float(t_s.mean())))
    tol = _tol(dim)
    lo = max(0, b - 1 - tol)
    rows = seg_t[:, lo : b + tol, :] >= t_s
    agreement = float(((rows.sum(axis=2) >= SPLIT_MIN_SEGMENTS).any(axis=1)).mean())
    return _Candidate(
        layout_type="side" if vertical else "stacked",
        rect_px=cam_rect,
        gameplay_full=False,
        gameplay_px=game_rect,
        confidence=min(face_ratio, agreement, contrast),
        agreement=agreement,
        contrast=contrast,
        motion_ratio=motion_ratio,
        measured=1,
    )


def _rect(px: tuple[int, int, int, int], width: int, height: int) -> dict:
    left, top, right, bottom = px
    x = round(left / width, 4)
    y = round(top / height, 4)
    return {
        "x": float(x),
        "y": float(y),
        "width": float(round(round(right / width, 4) - x, 4)),
        "height": float(round(round(bottom / height, 4) - y, 4)),
    }


def measure_layout(
    frames: Sequence[np.ndarray], faces: Sequence[Sequence[FaceBox]]
) -> LayoutMeasurement:
    _validate(frames, faces)
    n = len(frames)
    if n < MIN_FRAMES:
        return _manual("none", "too_few_frames", _evidence(n))

    gray = _to_gray_stack(frames)
    _, height, width = gray.shape

    valid = [
        [f for f in frame_faces if f[4] >= MIN_FACE_SCORE and f[2] >= 2 and f[3] >= 2]
        for frame_faces in faces
    ]
    best = None  # (frames, mean_score, members, anchor)
    for frame_faces in valid:
        for anchor in frame_faces:
            members, mean_score = _cluster(anchor, valid, width, height)
            if best is None or (len(members), mean_score) > (best[0], best[1]):
                best = (len(members), mean_score, members, anchor)
    if best is None or best[0] / n < MIN_FACE_RATIO:
        count = best[0] if best else 0
        return _manual("none", "no_stable_face", _evidence(n, count, count / n))
    face_frames, _, members, anchor = best
    face_ratio = face_frames / n

    for frame_faces in valid:
        for other in frame_faces:
            if _distance(anchor, other, width, height) > 2 * FACE_CLUSTER_RADIUS:
                other_members, _ = _cluster(other, valid, width, height)
                if len(other_members) / n >= MIN_FACE_RATIO:
                    return _manual(
                        "ambiguous",
                        "multiple_stable_faces",
                        _evidence(n, face_frames, face_ratio),
                    )

    ref = tuple(float(np.median([m[i] for m in members])) for i in range(4))
    md = _motion_map(gray)

    candidates = []
    overlay = _overlay(gray, md, ref, face_ratio)
    if overlay is not None:
        candidates.append(overlay)
    for vertical in (False, True):
        split = _split(gray, md, ref, face_ratio, vertical)
        if split is not None:
            candidates.append(split)

    if not candidates:
        return _manual("none", "no_layout_borders", _evidence(n, face_frames, face_ratio))
    if len(candidates) > 1:
        return _manual(
            "ambiguous",
            "ambiguous_layout",
            _evidence(n, face_frames, face_ratio, len(candidates)),
        )

    cand = candidates[0]
    evidence = _evidence(n, face_frames, face_ratio, 1, cand)
    if cand.confidence < DETECTED_CONFIDENCE:
        return _manual(cand.layout_type, "low_confidence", evidence, cand.confidence)

    camera = _rect(cand.rect_px, width, height)
    if cand.gameplay_full:
        gameplay = {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0}
    else:
        gameplay = _rect(cand.gameplay_px, width, height)  # type: ignore[arg-type]
    return LayoutMeasurement(
        status="detected",
        layout_type=cand.layout_type,  # type: ignore[arg-type]
        camera_rect=camera,
        gameplay_rect=gameplay,
        confidence=round(cand.confidence, 3),
        evidence=evidence,
        reason=None,
    )
