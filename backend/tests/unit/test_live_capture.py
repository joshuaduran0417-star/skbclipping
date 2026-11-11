from __future__ import annotations

import pytest

from src import live_capture


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("https://www.youtube.com/watch?v=DxgDeW-gIcU", ("youtube", "DxgDeW-gIcU")),
        ("https://youtube.com/live/DxgDeW-gIcU", ("youtube", "DxgDeW-gIcU")),
        ("https://youtube.com/@example/live", ("youtube", "/@example/live")),
        ("https://www.twitch.tv/Example_Channel", ("twitch", "Example_Channel")),
        ("https://kick.com/example-channel", ("kick", "example-channel")),
    ],
)
def test_identify_live_source_accepts_supported_public_urls(url, expected):
    assert live_capture.identify_live_source(url) == expected


@pytest.mark.parametrize(
    "url",
    [
        "https://twitch.tv/example/videos",
        "https://kick.com/example/videos/123",
        "https://example.com/live",
        "https://user:password@twitch.tv/example",
        "https://twitch.tv:8443/example",
        "file:///etc/passwd",
    ],
)
def test_identify_live_source_rejects_vods_unsupported_hosts_and_credentials(url):
    with pytest.raises(live_capture.LiveCaptureError):
        live_capture.identify_live_source(url)


def test_build_capture_command_maps_a_muxed_hls_feed():
    command = live_capture.build_capture_command(
        [("https://media.example/live.m3u8?token=secret", "av")],
        "/data/live-%06d.mp4",
        300,
    )

    assert command[command.index("-i") + 1] == "https://media.example/live.m3u8?token=secret"
    assert command[command.index("-map") + 1] == "0:v:0"
    assert command[command.index("-map", command.index("-map") + 1) + 1] == "0:a:0?"
    assert command[-1] == "/data/live-%06d.mp4"
    assert command[command.index("-segment_time") + 1] == "300"


def test_build_capture_command_maps_separate_video_and_audio_inputs():
    command = live_capture.build_capture_command(
        [("https://media.example/video.m3u8", "v"), ("https://media.example/audio.m3u8", "a")],
        "/data/live-%06d.mp4",
        600,
        start_number=4,
    )

    maps = [command[index + 1] for index, value in enumerate(command[:-1]) if value == "-map"]
    assert maps == ["0:v:0", "1:a:0?"]
    assert command[command.index("-segment_start_number") + 1] == "4"


def test_build_capture_command_rejects_non_http_media_urls():
    with pytest.raises(live_capture.LiveCaptureError):
        live_capture.build_capture_command(
            [("file:///etc/passwd", "av")], "/tmp/live-%06d.mp4", 300
        )


def test_live_media_resolution_requires_an_active_broadcast(monkeypatch):
    class FakeYoutubeDL:
        def __init__(self, _options):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def extract_info(self, _url, download=False):
            assert download is False
            return {
                "is_live": True,
                "title": "Public live",
                "url": "https://media.example/live.m3u8",
            }

    monkeypatch.setattr("yt_dlp.YoutubeDL", FakeYoutubeDL)
    assert live_capture.resolve_live_inputs("https://twitch.tv/example") == (
        [("https://media.example/live.m3u8", "av")],
        "Public live",
    )


def test_live_media_resolution_rejects_offline_channels(monkeypatch):
    class FakeYoutubeDL:
        def __init__(self, _options):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def extract_info(self, _url, download=False):
            return {"is_live": False, "live_status": "was_live"}

    monkeypatch.setattr("yt_dlp.YoutubeDL", FakeYoutubeDL)
    with pytest.raises(live_capture.LiveCaptureError, match="not live"):
        live_capture.resolve_live_inputs("https://twitch.tv/example")
