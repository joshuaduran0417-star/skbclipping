"""Build the FFmpeg composition for a saved Gaming layout."""

from pathlib import Path

from ..media.ffmpeg import ffprobe_video_size
from ..media.source_limits import probe_video_geometry
from .layout import CANVAS_H, CANVAS_W, GamingLayoutConfig, compute_layout


def build_gaming_vertical_plan(
    input_path: Path, config: GamingLayoutConfig
) -> tuple[str, str, float]:
    geometry = probe_video_geometry(input_path)
    if geometry is None:
        width, height = ffprobe_video_size(input_path)
    else:
        width, height = geometry.display_width, geometry.display_height
    layout = compute_layout(width, height, config)

    camera = layout["camera"]
    gameplay = layout["gameplay"]
    camera_crop = camera["crop"]
    gameplay_crop = gameplay["crop"]
    gameplay_image = gameplay["image"]

    filters = [
        (
            f"[0:v]scale={width}:{height}:flags=lanczos,setsar=1,"
            "split=3[camera_src][gameplay_src][background_src]"
        ),
    ]
    if layout["fill"] == "blur":
        filters.append(
            "[background_src]"
            f"scale={CANVAS_W}:{CANVAS_H}:force_original_aspect_ratio=increase,"
            f"crop={CANVAS_W}:{CANVAS_H},boxblur=20:10,setsar=1[background]"
        )
    else:
        filters.append(
            f"color=c=black:s={CANVAS_W}x{CANVAS_H}:r=30[background]"
        )

    filters.extend(
        [
            (
                f"[gameplay_src]crop={gameplay_crop['width']}:{gameplay_crop['height']}:"
                f"{gameplay_crop['x']}:{gameplay_crop['y']},"
                f"scale={gameplay_image['width']}:{gameplay_image['height']}:flags=lanczos,"
                f"setsar=1[gameplay]"
            ),
            (
                f"[camera_src]crop={camera_crop['width']}:{camera_crop['height']}:"
                f"{camera_crop['x']}:{camera_crop['y']},"
                f"scale={camera['image']['width']}:{camera['image']['height']}:flags=lanczos,"
                f"setsar=1[camera]"
            ),
            (
                f"[background][gameplay]overlay={gameplay_image['x']}:{gameplay_image['y']}:"
                "shortest=1[lower]"
            ),
            (
                f"[lower][camera]overlay={camera['image']['x']}:{camera['image']['y']}:"
                "shortest=1,setsar=1[vout]"
            ),
        ]
    )
    return ";".join(filters), "complex", layout["caption_y"] / CANVAS_H
