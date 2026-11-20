"""Layout measurement tests on synthetic frames, not real captures (spec 028).

Every frame is generated in-test with numpy/cv2: random-texture "gameplay"
that changes each frame, a static-tone "camera" panel and an ellipse "face".
"""

import cv2
import numpy as np
import pytest

from src.gaming.layout import GamingLayoutConfig, Rect, compute_layout
from src.gaming.layout_detect import measure_layout

N_FRAMES = 8
TOL = 0.01


def _gameplay(rng, w, h):
    base = rng.integers(0, 256, (h // 16, w // 16)).astype(np.float32)
    big = cv2.resize(base, (w, h), interpolation=cv2.INTER_LINEAR)
    return big + rng.normal(0, 20, (h, w)).astype(np.float32)


def _clip(
    seed,
    w,
    h,
    panels=(),
    faces_spec=(),
    outline=None,
):
    """panels: (x, y, cw, ch) camera areas; faces_spec: (fx, fy, fw, fh) per panel order."""
    rng = np.random.default_rng(seed)
    rs = np.random.default_rng(seed + 1000)
    tones = [30 + rs.normal(0, 6, (ch, cw)).astype(np.float32) for (_, _, cw, ch) in panels]
    frames, faces = [], []
    for _ in range(N_FRAMES):
        img = _gameplay(rng, w, h)
        for (px, py, cw, ch), tone in zip(panels, tones):
            img[py : py + ch, px : px + cw] = tone + rng.normal(0, 3, (ch, cw))
        img = np.clip(img, 0, 255)
        frame_faces = []
        for fx, fy, fw, fh in faces_spec:
            cv2.ellipse(
                img,
                (int(fx + fw / 2), int(fy + fh / 2)),
                (int(fw / 2), int(fh / 2)),
                0,
                0,
                360,
                200,
                -1,
            )
            jx, jy = (int(v) for v in rng.integers(-1, 2, 2))
            frame_faces.append((fx + jx, fy + jy, fw, fh, 0.9))
        if outline is not None:
            cv2.rectangle(img, outline[0], outline[1], 230, 3)
        frames.append(np.clip(np.round(img), 0, 255).astype(np.uint8))
        faces.append(frame_faces)
    return frames, faces


CORNERS = {
    "top_left": (19, 10),
    "top_right": (640 - 19 - 192, 10),
    "bottom_left": (19, 360 - 10 - 108),
    "bottom_right": (640 - 19 - 192, 360 - 10 - 108),
}


def _overlay_clip(seed, corner_xy):
    x, y = corner_xy
    return _clip(seed, 640, 360, [(x, y, 192, 108)], [(x + 96 - 20, y + 54 - 20, 40, 40)])


def _stacked_clip(seed=0):
    return _clip(seed, 360, 640, [(0, 0, 360, 224)], [(150, 82, 60, 60)])


def _side_clip(seed=0):
    return _clip(seed, 640, 360, [(0, 0, 192, 360)], [(71, 155, 50, 50)])


def _approx_rect(rect, x, y, w, h):
    assert rect["x"] == pytest.approx(x, abs=TOL)
    assert rect["y"] == pytest.approx(y, abs=TOL)
    assert rect["width"] == pytest.approx(w, abs=TOL)
    assert rect["height"] == pytest.approx(h, abs=TOL)


@pytest.mark.parametrize("seed", [0, 1, 2])
@pytest.mark.parametrize("corner", list(CORNERS))
def test_overlay_corners(corner, seed):
    x, y = CORNERS[corner]
    result = measure_layout(*_overlay_clip(seed, (x, y)))
    print(f"synthetic overlay {corner} seed={seed} confidence={result.confidence}")
    assert result.status == "detected"
    assert result.layout_type == "overlay"
    assert result.reason is None
    _approx_rect(result.camera_rect, x / 640, y / 360, 0.3, 0.3)
    assert result.gameplay_rect == {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0}
    assert result.confidence >= 0.75
    assert result.evidence["measured_borders"] == 4.0


def test_overlay_touching_frame_edges():
    frames, faces = _clip(0, 640, 360, [(448, 0, 192, 108)], [(448 + 76, 34, 40, 40)])
    result = measure_layout(frames, faces)
    print(f"synthetic overlay touching confidence={result.confidence}")
    assert result.status == "detected"
    assert result.layout_type == "overlay"
    assert result.camera_rect["y"] == 0.0
    assert result.camera_rect["x"] + result.camera_rect["width"] == 1.0
    assert result.evidence["measured_borders"] == 2.0


def test_stacked_camera_top():
    result = measure_layout(*_stacked_clip())
    print(f"synthetic stacked confidence={result.confidence}")
    assert result.status == "detected"
    assert result.layout_type == "stacked"
    _approx_rect(result.camera_rect, 0, 0, 1, 0.35)
    _approx_rect(result.gameplay_rect, 0, 0.35, 1, 0.65)
    cam, game = result.camera_rect, result.gameplay_rect
    assert cam["height"] + game["height"] == pytest.approx(1.0, abs=1e-4)
    assert cam["y"] + cam["height"] == pytest.approx(game["y"], abs=1e-4)
    assert result.confidence >= 0.75


def test_side_camera_left():
    result = measure_layout(*_side_clip())
    print(f"synthetic side confidence={result.confidence}")
    assert result.status == "detected"
    assert result.layout_type == "side"
    _approx_rect(result.camera_rect, 0, 0, 0.3, 1)
    _approx_rect(result.gameplay_rect, 0.3, 0, 0.7, 1)
    cam, game = result.camera_rect, result.gameplay_rect
    assert cam["width"] + game["width"] == pytest.approx(1.0, abs=1e-4)
    assert cam["x"] + cam["width"] == pytest.approx(game["x"], abs=1e-4)
    assert result.confidence >= 0.75


def test_no_face():
    frames, _ = _overlay_clip(0, CORNERS["top_left"])
    result = measure_layout(frames, [[] for _ in frames])
    assert result.status == "needs_manual"
    assert result.layout_type == "none"
    assert result.reason == "no_stable_face"
    assert result.confidence == 0.0
    assert result.camera_rect is None and result.gameplay_rect is None


def test_face_without_borders():
    frames, faces = _clip(0, 640, 360, [], [(300, 160, 40, 40)])
    result = measure_layout(frames, faces)
    assert result.status == "needs_manual"
    assert result.layout_type == "none"
    assert result.reason == "no_layout_borders"
    assert result.camera_rect is None and result.gameplay_rect is None


def test_two_stable_faces():
    frames, faces = _clip(
        0,
        640,
        360,
        [(19, 10, 192, 108), (429, 10, 192, 108)],
        [(19 + 76, 10 + 34, 40, 40), (429 + 76, 10 + 34, 40, 40)],
    )
    result = measure_layout(frames, faces)
    assert result.status == "needs_manual"
    assert result.layout_type == "ambiguous"
    assert result.reason == "multiple_stable_faces"
    assert result.camera_rect is None and result.gameplay_rect is None


def test_overlay_and_split_ambiguous():
    frames, faces = _clip(
        0,
        360,
        640,
        [(0, 0, 360, 224)],
        [(150, 82, 60, 60)],
        outline=((90, 32), (270, 192)),
    )
    result = measure_layout(frames, faces)
    assert result.status == "needs_manual"
    assert result.layout_type == "ambiguous"
    assert result.reason == "ambiguous_layout"
    assert result.evidence["candidates"] == 2
    assert result.camera_rect is None and result.gameplay_rect is None


def test_low_confidence():
    frames, faces = _overlay_clip(0, CORNERS["top_left"])
    faces = [f if i < 5 else [] for i, f in enumerate(faces)]
    result = measure_layout(frames, faces)
    print(f"synthetic low confidence={result.confidence}")
    assert result.status == "needs_manual"
    assert result.layout_type == "overlay"
    assert result.reason == "low_confidence"
    assert result.confidence == 0.625
    assert result.camera_rect is None and result.gameplay_rect is None


def test_bgr_matches_gray():
    frames, faces = _overlay_clip(0, CORNERS["top_left"])
    bgr = [cv2.cvtColor(f, cv2.COLOR_GRAY2BGR) for f in frames]
    gray_result = measure_layout(frames, faces)
    bgr_result = measure_layout(bgr, faces)
    assert gray_result.status == "detected"
    assert bgr_result.camera_rect == gray_result.camera_rect
    assert bgr_result.gameplay_rect == gray_result.gameplay_rect


@pytest.mark.parametrize(
    "builder",
    [
        lambda: _overlay_clip(0, CORNERS["top_left"]),
        lambda: _stacked_clip(),
        lambda: _side_clip(),
        lambda: _overlay_clip(1, CORNERS["bottom_right"]),
    ],
)
def test_detected_rects_are_valid_layout_inputs(builder):
    result = measure_layout(*builder())
    assert result.status == "detected"
    camera = Rect(**result.camera_rect)
    gameplay = Rect(**result.gameplay_rect)
    config = GamingLayoutConfig(camera_rect=camera, gameplay_rect=gameplay)
    compute_layout(1920, 1080, config)
    assert set(result.to_dict()) == {
        "status",
        "layout_type",
        "camera_rect",
        "gameplay_rect",
        "confidence",
        "evidence",
        "reason",
    }


def _blank(w=64, h=48, n=4):
    return [np.zeros((h, w), dtype=np.uint8) for _ in range(n)]


def _contract_different_sizes():
    frames = _blank()
    frames[2] = np.zeros((40, 64), dtype=np.uint8)
    return frames, [[] for _ in frames]


def _contract_faces_length():
    frames = _blank()
    return frames, [[] for _ in range(3)]


def _contract_dtype():
    frames = [f.astype(np.float32) for f in _blank()]
    return frames, [[] for _ in frames]


def _contract_wide():
    frames = _blank(w=961, h=32)
    return frames, [[] for _ in frames]


@pytest.mark.parametrize(
    "builder",
    [_contract_different_sizes, _contract_faces_length, _contract_dtype, _contract_wide],
)
def test_contract_errors(builder):
    frames, faces = builder()
    with pytest.raises(ValueError):
        measure_layout(frames, faces)


@pytest.mark.parametrize("count", [1, 3])
def test_too_few_frames(count):
    frames = _blank(n=count)
    result = measure_layout(frames, [[] for _ in frames])
    assert result.status == "needs_manual"
    assert result.reason == "too_few_frames"
    assert result.evidence["frames"] == count
    assert result.camera_rect is None and result.gameplay_rect is None
