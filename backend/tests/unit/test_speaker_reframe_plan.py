from pathlib import Path

from src.media import reframing


def _regions():
    return {
        "left": {
            "center_x": 320,
            "roi_w": 640,
            "roi_h": 360,
            "roi_x": 0,
            "roi_y": 0,
            "tile_w": 640,
            "tile_h": 720,
            "tile_x": 0,
            "tile_y": 0,
        },
        "right": {
            "center_x": 1600,
            "roi_w": 640,
            "roi_h": 360,
            "roi_x": 1280,
            "roi_y": 0,
            "tile_w": 640,
            "tile_h": 720,
            "tile_x": 1280,
            "tile_y": 0,
        },
    }


def test_split_plan_samples_full_clip_even_when_scenes_change(monkeypatch, tmp_path):
    clip = tmp_path / "clip.mp4"
    calls = []

    monkeypatch.setattr(reframing, "ffprobe_video_size", lambda _path: (1920, 1080))
    monkeypatch.setattr(reframing, "ffprobe_duration", lambda _path: 90.0)
    monkeypatch.setattr(
        reframing,
        "count_scene_cuts",
        lambda _path: (_ for _ in ()).throw(AssertionError("split should inspect all scenes")),
    )

    def detect_faces(_path, start, end, sample_interval):
        calls.append((start, end, sample_interval))
        return []

    monkeypatch.setattr(reframing, "detect_faces_in_clip", detect_faces)
    monkeypatch.setattr(
        reframing, "cluster_two_face_regions", lambda *_args: _regions()
    )

    plan = reframing.detect_speaker_reframe_plan(clip, "vertical_split")

    assert plan is not None
    assert plan["mode"] == "split"
    assert calls == [(0, 90.0, 1.5)]


def test_pan_still_skips_unstable_many_scene_clips(monkeypatch, tmp_path):
    clip = tmp_path / "clip.mp4"
    monkeypatch.setattr(reframing, "ffprobe_video_size", lambda _path: (1920, 1080))
    monkeypatch.setattr(reframing, "count_scene_cuts", lambda _path: 3)
    monkeypatch.setattr(
        reframing,
        "detect_faces_in_clip",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(
            AssertionError("pan should skip before face analysis")
        ),
    )

    assert reframing.detect_speaker_reframe_plan(clip, "vertical_pan") is None


def test_face_detection_returns_for_empty_interval(monkeypatch, tmp_path):
    monkeypatch.setattr(
        reframing,
        "_open_face_detectors",
        lambda: (_ for _ in ()).throw(AssertionError("no frames to inspect")),
    )

    assert reframing.detect_faces_in_clip(tmp_path / "clip.mp4", 2.0, 2.0) == []


def test_caption_probe_reuses_checked_split_plan(monkeypatch, tmp_path):
    regions = _regions()
    plan = {"mode": "split", "regions": regions}
    monkeypatch.setattr(
        reframing,
        "detect_speaker_reframe_plan",
        lambda *_args: (_ for _ in ()).throw(AssertionError("plan should be reused")),
    )

    video_filter, mode = reframing.caption_probe_plan(
        tmp_path / "clip.mp4",
        "vertical_split",
        speaker_plan=plan,
        speaker_plan_checked=True,
    )

    assert mode == "complex"
    assert "vstack" in video_filter
