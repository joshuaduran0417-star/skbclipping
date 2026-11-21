from __future__ import annotations

from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src import live_capture
from src.workers import live_capture as live_worker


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


async def test_live_segment_processing_preserves_selected_styles(monkeypatch, tmp_path):
    config = SimpleNamespace(
        default_processing_mode="fast",
        monetization_enabled=False,
        temp_dir=str(tmp_path),
    )
    db = object()
    session = {
        "id": "session-1",
        "user_id": "owner",
        "clip_length": "auto",
        "clips_per_interval": 2,
        "output_format": "vertical_split",
        "subtitle_language": "es",
    }

    @asynccontextmanager
    async def no_op_allowance_guard(*_args, **_kwargs):
        yield

    class TaskServiceStub:
        def __init__(self, *_args):
            pass

        async def create_task_with_source(self, **kwargs):
            assert kwargs["caption_template"] == "hormozi"
            return "task-1"

    class BillingStub:
        async def get_usage_summary(self, _user_id):
            return {"monetization_enabled": False}

        async def assert_can_create_task(self, *_args):
            return None

    monkeypatch.setattr(live_worker, "get_config", lambda: config)
    monkeypatch.setattr(live_worker, "AsyncSessionLocal", lambda: _db_context(db))
    monkeypatch.setattr(live_worker, "generation_allowance_guard", no_op_allowance_guard)
    monkeypatch.setattr(live_worker, "TaskService", TaskServiceStub)
    monkeypatch.setattr(live_worker, "BillingService", lambda *_args: BillingStub())
    monkeypatch.setattr(live_worker.TaskRepository, "save_source_metadata", AsyncMock())
    repository = live_worker.LiveSessionRepository()
    monkeypatch.setattr(
        repository, "create_segment", AsyncMock(return_value={"id": "segment-1"})
    )
    monkeypatch.setattr(repository, "update_segment", AsyncMock())
    monkeypatch.setattr(live_worker, "LiveSessionRepository", lambda: repository)
    enqueue = AsyncMock(return_value="job-1")
    monkeypatch.setattr(live_worker.JobQueue, "enqueue_processing_job", enqueue)

    await live_worker._enqueue_segment(
        session,
        0,
        tmp_path / "segment.mp4",
        300,
        caption_template="hormozi",
        hook_style="boxed",
        output_format="vertical_split",
    )

    live_worker.TaskRepository.save_source_metadata.assert_awaited_once()
    metadata = live_worker.TaskRepository.save_source_metadata.await_args.args[2]
    assert metadata["caption_template"] == "hormozi"
    assert metadata["hook_style"] == "boxed"
    assert metadata["output_format"] == "vertical_split"
    assert metadata["subtitle_language"] == "es"
    assert enqueue.await_args.kwargs["hook_style"] == "boxed"
    assert enqueue.await_args.args[9] == "hormozi"
    assert enqueue.await_args.args[11] == "vertical_split"


async def test_live_segment_maps_legacy_gaming_session_to_vertical(monkeypatch, tmp_path):
    config = SimpleNamespace(
        default_processing_mode="fast",
        monetization_enabled=False,
        temp_dir=str(tmp_path),
    )
    db = object()
    session = {
        "id": "session-1",
        "user_id": "owner",
        "clip_length": "auto",
        "clips_per_interval": 2,
        "output_format": "gaming",
        "subtitle_language": "es",
    }

    @asynccontextmanager
    async def no_op_allowance_guard(*_args, **_kwargs):
        yield

    class TaskServiceStub:
        def __init__(self, *_args):
            pass

        async def create_task_with_source(self, **kwargs):
            assert kwargs["caption_template"] == "hormozi"
            return "task-1"

    class BillingStub:
        async def get_usage_summary(self, _user_id):
            return {"monetization_enabled": False}

        async def assert_can_create_task(self, *_args):
            return None

    monkeypatch.setattr(live_worker, "get_config", lambda: config)
    monkeypatch.setattr(live_worker, "AsyncSessionLocal", lambda: _db_context(db))
    monkeypatch.setattr(live_worker, "generation_allowance_guard", no_op_allowance_guard)
    monkeypatch.setattr(live_worker, "TaskService", TaskServiceStub)
    monkeypatch.setattr(live_worker, "BillingService", lambda *_args: BillingStub())
    monkeypatch.setattr(live_worker.TaskRepository, "save_source_metadata", AsyncMock())
    repository = live_worker.LiveSessionRepository()
    monkeypatch.setattr(
        repository, "create_segment", AsyncMock(return_value={"id": "segment-1"})
    )
    monkeypatch.setattr(repository, "update_segment", AsyncMock())
    monkeypatch.setattr(live_worker, "LiveSessionRepository", lambda: repository)
    enqueue = AsyncMock(return_value="job-1")
    monkeypatch.setattr(live_worker.JobQueue, "enqueue_processing_job", enqueue)

    await live_worker._enqueue_segment(
        session,
        0,
        tmp_path / "segment.mp4",
        300,
        caption_template="hormozi",
        hook_style="boxed",
        output_format="gaming",
    )

    live_worker.TaskRepository.save_source_metadata.assert_awaited_once()
    metadata = live_worker.TaskRepository.save_source_metadata.await_args.args[2]
    assert metadata["caption_template"] == "hormozi"
    assert metadata["hook_style"] == "boxed"
    assert metadata["output_format"] == "vertical"
    assert metadata["subtitle_language"] == "es"
    assert enqueue.await_args.kwargs["hook_style"] == "boxed"
    assert enqueue.await_args.args[9] == "hormozi"
    assert enqueue.await_args.args[11] == "vertical"


def _db_context(db):
    @asynccontextmanager
    async def context():
        yield db

    return context()


def test_live_media_resolution_requires_an_active_broadcast(monkeypatch):
    class FakeYoutubeDL:
        def __init__(self, _options):
            assert _options["format"] == (
                "best[protocol^=m3u8]/"
                "bestvideo[protocol^=m3u8]+bestaudio[protocol^=m3u8]/"
                "bestvideo+bestaudio/bestvideo/best"
            )

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def extract_info(self, _url, download=False):
            assert download is False
            return {
                "is_live": True,
                "title": "Public live",
                "categories": ["Gaming", "Apex Legends"],
                "url": "https://media.example/live.m3u8",
            }

    monkeypatch.setattr("yt_dlp.YoutubeDL", FakeYoutubeDL)
    assert live_capture.resolve_live_inputs("https://twitch.tv/example") == (
        [("https://media.example/live.m3u8", "av")],
        "Public live",
        None,
    )


def test_live_media_resolution_accepts_separate_video_and_audio_formats(monkeypatch):
    class FakeYoutubeDL:
        def __init__(self, _options):
            assert "bestvideo[protocol^=m3u8]+bestaudio[protocol^=m3u8]" in _options["format"]

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def extract_info(self, _url, download=False):
            assert download is False
            return {
                "is_live": True,
                "title": "Public live",
                "requested_formats": [
                    {"url": "https://media.example/video.m3u8", "vcodec": "avc1", "acodec": "none"},
                    {"url": "https://media.example/audio.m3u8", "vcodec": "none", "acodec": "mp4a"},
                ],
            }

    monkeypatch.setattr("yt_dlp.YoutubeDL", FakeYoutubeDL)
    assert live_capture.resolve_live_inputs("https://www.youtube.com/watch?v=DxgDeW-gIcU") == (
        [
            ("https://media.example/video.m3u8", "v"),
            ("https://media.example/audio.m3u8", "a"),
        ],
        "Public live",
        "DxgDeW-gIcU",
    )


def test_live_media_resolution_returns_video_id_for_youtube_channel(monkeypatch):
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
                "id": "DxgDeW-gIcU",
                "title": "Public live",
                "url": "https://media.example/live.m3u8",
            }

    monkeypatch.setattr("yt_dlp.YoutubeDL", FakeYoutubeDL)
    assert live_capture.resolve_live_inputs("https://youtube.com/@creator/live") == (
        [("https://media.example/live.m3u8", "av")],
        "Public live",
        "DxgDeW-gIcU",
    )


def test_game_title_reads_specific_platform_category():
    assert live_capture._game_title_from_info(
        {"categories": ["Gaming", "Apex Legends"]}
    ) == "Apex Legends"


def test_game_title_ignores_generic_live_categories():
    assert live_capture._game_title_from_info({"category": "Gaming"}) is None
    assert live_capture._game_title_from_info(
        {"categories": ["Just Chatting", "Gaming"]}
    ) is None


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
