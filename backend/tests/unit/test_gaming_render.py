from pathlib import Path
import shutil
import subprocess
from types import SimpleNamespace

import pytest

from src.gaming.layout import GamingLayoutConfig, Rect, compute_layout
from src.gaming.render import build_gaming_vertical_plan
from src.media.ffmpeg import ffprobe_duration, ffprobe_has_audio, ffprobe_video_size
from src.video_utils import create_optimized_clip


def _config(*, fill: str = "blur", overlap: bool = False) -> GamingLayoutConfig:
    return GamingLayoutConfig(
        camera_rect=Rect(x=0.1, y=0.05, width=0.3, height=0.25),
        gameplay_rect=(
            Rect(x=0.0, y=0.0, width=0.85, height=0.85)
            if overlap
            else Rect(x=0.05, y=0.4, width=0.9, height=0.55)
        ),
        camera_share=0.3,
        fill=fill,
    )


def test_gaming_plan_composes_cropped_gameplay_and_camera(monkeypatch):
    monkeypatch.setattr(
        "src.gaming.render.probe_video_geometry",
        lambda _path: SimpleNamespace(display_width=1920, display_height=1080),
    )
    config = _config(fill="black")
    layout = compute_layout(1920, 1080, config)

    graph, mode, caption_y = build_gaming_vertical_plan(Path("source.mp4"), config)

    assert mode == "complex"
    assert "[background][gameplay]overlay=" in graph
    assert "[lower][camera]overlay=" in graph
    assert "[vout]" in graph
    assert f"crop={layout['camera']['crop']['width']}:{layout['camera']['crop']['height']}" in graph
    assert f"crop={layout['gameplay']['crop']['width']}:{layout['gameplay']['crop']['height']}" in graph
    assert "color=c=black:s=1080x1920" in graph
    assert "boxblur" not in graph
    assert caption_y == pytest.approx(layout["caption_y"] / 1920)


def test_overlapping_regions_use_the_safe_blurred_fill(monkeypatch):
    monkeypatch.setattr(
        "src.gaming.render.probe_video_geometry",
        lambda _path: SimpleNamespace(display_width=1920, display_height=1080),
    )
    config = _config(fill="black", overlap=True)

    graph, mode, _ = build_gaming_vertical_plan(Path("source.mp4"), config)

    assert mode == "complex"
    assert "boxblur=20:10" in graph
    assert "color=c=black" not in graph


def test_gaming_plan_uses_ffprobe_when_display_geometry_is_unavailable(monkeypatch):
    monkeypatch.setattr("src.gaming.render.probe_video_geometry", lambda _path: None)
    monkeypatch.setattr("src.gaming.render.ffprobe_video_size", lambda _path: (1280, 720))

    graph, mode, _ = build_gaming_vertical_plan(Path("source.mp4"), _config())

    assert mode == "complex"
    assert "[vout]" in graph


@pytest.mark.skipif(
    not shutil.which("ffmpeg") or not shutil.which("ffprobe"),
    reason="FFmpeg is required for the MP4 render check",
)
def test_gaming_composition_exports_vertical_mp4_with_source_audio(tmp_path):
    source = tmp_path / "source.mp4"
    output = tmp_path / "gaming.mp4"
    result = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=640x360:rate=24",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=800:sample_rate=44100",
            "-t",
            "1.5",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            str(source),
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stderr

    success = create_optimized_clip(
        source,
        0,
        1.5,
        output,
        add_subtitles=False,
        output_format="vertical",
        keep_ranges=[(0, 1.5)],
        extend_to_sentence=False,
        gaming_layout=_config(),
    )

    assert success
    assert ffprobe_video_size(output) == (1080, 1920)
    assert ffprobe_has_audio(output)
    assert ffprobe_duration(output) == pytest.approx(1.5, abs=0.15)
