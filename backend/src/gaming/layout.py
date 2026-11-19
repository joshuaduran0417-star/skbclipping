"""``GamingLayoutConfig`` v1 and the pure ``compute_layout`` geometry.

The same algorithm lives in ``frontend/src/lib/gaming/layout.ts`` and both are
checked against the fixtures in ``shared/fixtures/gaming-layout``. This module
only computes rectangles in pixels; it never builds ffmpeg filters.

Every output coordinate is an even integer: ``E(v) = floor(v / 2) * 2``.
"""

from __future__ import annotations

import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

CANVAS_W = 1080
CANVAS_H = 1920
EPSILON = 1e-9
MIN_WINDOW_PX = 2
WINDOW_TOO_SMALL = "gaming layout: window smaller than 2px"


class GamingLayoutError(ValueError):
    """The config cannot produce a usable window for this source."""


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Rect(Model):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    width: float = Field(gt=0, le=1)
    height: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def inside_unit_square(self):
        if self.x + self.width > 1 + EPSILON:
            raise ValueError("x + width must not exceed 1")
        if self.y + self.height > 1 + EPSILON:
            raise ValueError("y + height must not exceed 1")
        return self


class GamingLayoutConfig(Model):
    schema_version: Literal[1] = 1
    camera_rect: Rect
    gameplay_rect: Rect
    camera_share: Literal[0.2, 0.3, 0.4] = 0.3
    camera_zoom: float = Field(default=1.0, ge=1.0, le=1.5)
    gameplay_mode: Literal["full", "center"] = "full"
    fill: Literal["blur", "black"] = "blur"
    hud_margin: float = Field(default=0.0, ge=0.0, le=0.2)
    captions_y: float = Field(default=0.8, ge=0.0, le=1.0)
    locked: bool = False


def _even(value: float) -> int:
    return math.floor(value / 2) * 2


def _clamp(value: float, low: float, high: float) -> float:
    return min(max(value, low), high)


def _match_aspect(
    window: tuple[float, float, float, float],
    aspect: float,
    source_w: int,
    source_h: int,
) -> dict:
    """Shrink ``window`` to ``aspect`` around its centre, then snap to even px."""
    wx, wy, ww, wh = window
    cx = wx + ww / 2
    cy = wy + wh / 2
    if ww / wh > aspect:
        ww2, wh2 = wh * aspect, wh
    else:
        ww2, wh2 = ww, ww / aspect
    return _snap(cx, cy, ww2, wh2, source_w, source_h)


def _require_window(width: int, height: int) -> None:
    if width < MIN_WINDOW_PX or height < MIN_WINDOW_PX:
        raise GamingLayoutError(WINDOW_TOO_SMALL)


def _snap(
    cx: float, cy: float, ww: float, wh: float, source_w: int, source_h: int
) -> dict:
    px = _even(_clamp(cx - ww / 2, 0, source_w - ww))
    py = _even(_clamp(cy - wh / 2, 0, source_h - wh))
    width = _even(ww)
    height = _even(wh)
    _require_window(width, height)
    return {"x": px, "y": py, "width": width, "height": height}


def _rects_overlap(a: Rect, b: Rect) -> bool:
    overlap_w = min(a.x + a.width, b.x + b.width) - max(a.x, b.x)
    overlap_h = min(a.y + a.height, b.y + b.height) - max(a.y, b.y)
    return overlap_w > EPSILON and overlap_h > EPSILON


def compute_layout(
    source_width: int, source_height: int, config: GamingLayoutConfig
) -> dict:
    """Return the pixel rectangles for the camera and gameplay areas.

    Raises ``GamingLayoutError`` when any window would be under 2 px.
    """
    _require_window(source_width, source_height)
    camera_h = _even(config.camera_share * CANVAS_H)
    camera_area = {"x": 0, "y": 0, "width": CANVAS_W, "height": camera_h}
    gameplay_area = {
        "x": 0,
        "y": camera_h,
        "width": CANVAS_W,
        "height": CANVAS_H - camera_h,
    }

    # Camera window: rect in source px, zoomed around its centre, cover-matched.
    cam = config.camera_rect
    cam_x = cam.x * source_width
    cam_y = cam.y * source_height
    cam_w = cam.width * source_width
    cam_h = cam.height * source_height
    cam_cx = cam_x + cam_w / 2
    cam_cy = cam_y + cam_h / 2
    zoom_w = cam_w / config.camera_zoom
    zoom_h = cam_h / config.camera_zoom
    zoom_x = _clamp(cam_cx - zoom_w / 2, 0, source_width - zoom_w)
    zoom_y = _clamp(cam_cy - zoom_h / 2, 0, source_height - zoom_h)
    camera_crop = _match_aspect(
        (zoom_x, zoom_y, zoom_w, zoom_h),
        camera_area["width"] / camera_area["height"],
        source_width,
        source_height,
    )

    # Gameplay window: rect inset by hud_margin, in source px.
    game = config.gameplay_rect
    margin = config.hud_margin
    game_x = game.x + game.width * margin
    game_y = game.y + game.height * margin
    game_w = game.width * (1 - 2 * margin)
    game_h = game.height * (1 - 2 * margin)
    window = (
        game_x * source_width,
        game_y * source_height,
        game_w * source_width,
        game_h * source_height,
    )

    overlap = _rects_overlap(config.camera_rect, config.gameplay_rect)
    mode = "full" if overlap else config.gameplay_mode
    fill = "blur" if overlap else config.fill

    if mode == "full":
        wx, wy, ww, wh = window
        gameplay_crop = _snap(
            wx + ww / 2, wy + wh / 2, ww, wh, source_width, source_height
        )
        scale = min(
            gameplay_area["width"] / gameplay_crop["width"],
            gameplay_area["height"] / gameplay_crop["height"],
        )
        image_w = _even(gameplay_crop["width"] * scale)
        image_h = _even(gameplay_crop["height"] * scale)
        _require_window(image_w, image_h)
        gameplay_image = {
            "x": gameplay_area["x"] + _even((gameplay_area["width"] - image_w) / 2),
            "y": gameplay_area["y"] + _even((gameplay_area["height"] - image_h) / 2),
            "width": image_w,
            "height": image_h,
        }
    else:
        gameplay_crop = _match_aspect(
            window,
            gameplay_area["width"] / gameplay_area["height"],
            source_width,
            source_height,
        )
        gameplay_image = dict(gameplay_area)

    return {
        "schema_version": 1,
        "canvas": {"width": CANVAS_W, "height": CANVAS_H},
        "camera": {
            "area": camera_area,
            "crop": camera_crop,
            "image": dict(camera_area),
        },
        "gameplay": {
            "area": gameplay_area,
            "crop": gameplay_crop,
            "image": gameplay_image,
        },
        "fill": fill,
        "caption_y": _even(config.captions_y * CANVAS_H),
        "overlap": overlap,
    }
