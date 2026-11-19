"""Live-source validation and FFmpeg capture command construction."""

from __future__ import annotations

import re
from urllib.parse import urlparse

from .youtube_utils import get_youtube_video_id

_TWITCH_CHANNEL = re.compile(r"^[A-Za-z0-9_]{1,25}$")
_KICK_CHANNEL = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_YOUTUBE_CHANNEL = re.compile(r"^/@[A-Za-z0-9._-]+/live$|^/(?:channel|c|user)/[A-Za-z0-9._-]+/live$")
_SAFE_SESSION_ID = re.compile(r"^[0-9a-f]{32}$")
_LIVE_FORMAT_SELECTOR = (
    "best[protocol^=m3u8]/"
    "bestvideo[protocol^=m3u8]+bestaudio[protocol^=m3u8]/"
    "bestvideo+bestaudio/bestvideo/best"
)
_GENERIC_LIVE_CATEGORIES = {
    "entertainment",
    "games",
    "gaming",
    "just chatting",
    "music",
    "news & politics",
    "other",
    "people & blogs",
    "sports",
    "unknown",
}


def _game_title_from_info(info: dict) -> str | None:
    """Return a specific game name exposed by the live platform metadata."""
    candidates = [info.get(key) for key in ("game_name", "game_title", "game")]
    categories = info.get("categories")
    if isinstance(categories, str):
        candidates.append(categories)
    elif isinstance(categories, list):
        candidates.extend(categories)
    candidates.append(info.get("category"))

    for candidate in candidates:
        if not isinstance(candidate, str):
            continue
        title = " ".join(candidate.split())
        normalized = re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()
        if (
            title
            and len(title) <= 120
            and normalized not in _GENERIC_LIVE_CATEGORIES
        ):
            return title
    return None


class LiveCaptureError(ValueError):
    """A live source is invalid, offline, or not directly capturable."""


def identify_live_source(url: str) -> tuple[str, str]:
    """Return a supported platform and channel/video identifier."""
    try:
        parsed = urlparse(url.strip())
        port = parsed.port
    except (AttributeError, ValueError):
        raise LiveCaptureError("Enter a valid public live-stream URL.") from None
    if (
        parsed.scheme not in {"http", "https"}
        or parsed.username
        or parsed.password
        or port not in {None, 80, 443}
    ):
        raise LiveCaptureError("Enter a valid public live-stream URL.")

    host = (parsed.hostname or "").lower().removeprefix("www.")
    if host in {"youtube.com", "m.youtube.com", "music.youtube.com"}:
        video_id = get_youtube_video_id(url)
        if video_id:
            return "youtube", video_id
        if _YOUTUBE_CHANNEL.fullmatch(parsed.path.rstrip("/")):
            return "youtube", parsed.path.rstrip("/")
    elif host in {"twitch.tv", "m.twitch.tv", "go.twitch.tv"}:
        channel = parsed.path.strip("/")
        if _TWITCH_CHANNEL.fullmatch(channel) and channel.lower() not in {
            "videos", "directory", "search", "settings",
        }:
            return "twitch", channel
    elif host == "kick.com":
        channel = parsed.path.strip("/")
        if _KICK_CHANNEL.fullmatch(channel) and channel.lower() not in {
            "video", "videos", "categories", "browse", "search",
        }:
            return "kick", channel

    raise LiveCaptureError(
        "Use a YouTube Live video, Twitch channel, or Kick channel URL."
    )


def resolve_live_inputs(
    url: str,
) -> tuple[list[tuple[str, str]], str, str | None, str | None]:
    """Resolve a currently-live URL to direct media inputs with yt-dlp.

    Only stream URLs from supported platforms are accepted. Returned media URLs
    stay in process memory and must not be logged or persisted.
    """
    source_type, source_id = identify_live_source(url)
    from yt_dlp import YoutubeDL

    options = {
        "format": _LIVE_FORMAT_SELECTOR,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 20,
        "retries": 1,
        "fragment_retries": 2,
    }
    try:
        with YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as exc:
        raise LiveCaptureError(
            "Couldn't connect to this live stream. Check that it is public and still live."
        ) from exc

    if not isinstance(info, dict) or not (
        info.get("is_live") is True or info.get("live_status") == "is_live"
    ):
        raise LiveCaptureError("This channel is not live right now.")

    requested = info.get("requested_formats")
    if isinstance(requested, list) and requested:
        inputs = [
            (str(item.get("url") or ""), "v" if item.get("vcodec") != "none" else "a")
            for item in requested
            if isinstance(item, dict) and item.get("url")
        ]
    else:
        media_url = info.get("url")
        inputs = [(str(media_url), "av")] if media_url else []
    if not inputs:
        raise LiveCaptureError("This live stream did not provide a playable media feed.")

    title = str(info.get("title") or info.get("channel") or info.get("uploader") or "Live stream")
    source_video_id = None
    if source_type == "youtube":
        candidate = str(info.get("id") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate):
            candidate = get_youtube_video_id(str(info.get("webpage_url") or "")) or ""
        if not candidate and re.fullmatch(r"[A-Za-z0-9_-]{11}", source_id):
            candidate = source_id
        if re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate):
            source_video_id = candidate
    return inputs, title[:200], source_video_id, _game_title_from_info(info)


def build_capture_command(
    inputs: list[tuple[str, str]],
    output_pattern: str,
    interval_seconds: int,
    start_number: int = 0,
) -> list[str]:
    """Build a stream-copy FFmpeg command that closes each MP4 interval."""
    if not inputs or interval_seconds < 60 or start_number < 0:
        raise ValueError("Invalid live capture settings")

    command = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]
    for media_url, _kind in inputs:
        if not media_url.startswith(("http://", "https://")):
            raise LiveCaptureError("The live-stream provider returned an unsupported media URL.")
        command.extend(["-i", media_url])

    video_input = next((i for i, (_, kind) in enumerate(inputs) if kind in {"v", "av"}), None)
    audio_input = next((i for i, (_, kind) in enumerate(inputs) if kind in {"a", "av"}), None)
    if video_input is None:
        raise LiveCaptureError("This live stream did not provide a video feed.")
    command.extend(["-map", f"{video_input}:v:0"])
    if audio_input is not None:
        command.extend(["-map", f"{audio_input}:a:0?"])
    command.extend([
        "-c", "copy",
        "-f", "segment",
        "-segment_time", str(interval_seconds),
        "-segment_start_number", str(start_number),
        "-reset_timestamps", "1",
        "-segment_format", "mp4",
        "-segment_format_options", "movflags=+faststart",
        output_pattern,
    ])
    return command


def segment_path(config, session_id: str, index: int):
    """Return a safe per-session segment path in the shared uploads volume."""
    if not _SAFE_SESSION_ID.fullmatch(session_id) or index < 0:
        raise ValueError("Invalid live segment identity")
    from pathlib import Path

    uploads = Path(config.temp_dir) / "uploads"
    uploads.mkdir(parents=True, exist_ok=True)
    return uploads / f"live-{session_id}-{index:06d}.mp4"
