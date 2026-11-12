import { youtubeVideoId } from "@/lib/youtube-url";

const TWITCH_CHANNEL = /^[A-Za-z0-9_]{1,25}$/;
const KICK_CHANNEL = /^[A-Za-z0-9_-]{1,64}$/;
const YOUTUBE_CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

function isPublicWebUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol)
      || url.username
      || url.password
      || (url.port && !["80", "443"].includes(url.port))
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function livePlayerUrl(
  sourceType: string,
  sourceUrl: string,
  parentHostname: string,
  resolvedVideoId?: string | null,
): string | null {
  const source = isPublicWebUrl(sourceUrl);
  if (!source) return null;
  const host = source.hostname.toLowerCase().replace(/^www\./, "");
  const path = source.pathname.split("/").filter(Boolean);

  if (
    sourceType === "youtube"
    && (host === "youtube.com" || host.endsWith(".youtube.com"))
  ) {
    if (resolvedVideoId && /^[A-Za-z0-9_-]{11}$/.test(resolvedVideoId)) {
      return `https://www.youtube-nocookie.com/embed/${resolvedVideoId}?playsinline=1`;
    }
    const videoId = youtubeVideoId(source.toString());
    if (videoId) {
      return `https://www.youtube-nocookie.com/embed/${videoId}?playsinline=1`;
    }
    if (
      path.length === 3
      && path[path.length - 1] === "live"
      && path[0] === "channel"
      && YOUTUBE_CHANNEL_ID.test(path[1])
    ) {
      const query = new URLSearchParams({ channel: path[1] });
      return `https://www.youtube.com/embed/live_stream?${query}`;
    }
    return null;
  }

  if (
    sourceType === "twitch"
    && ["twitch.tv", "m.twitch.tv", "go.twitch.tv"].includes(host)
    && path.length === 1
    && TWITCH_CHANNEL.test(path[0])
    && parentHostname
  ) {
    const query = new URLSearchParams({
      channel: path[0],
      parent: parentHostname,
      autoplay: "false",
      muted: "true",
    });
    return `https://player.twitch.tv/?${query}`;
  }

  if (
    sourceType === "kick"
    && host === "kick.com"
    && path.length === 1
    && KICK_CHANNEL.test(path[0])
  ) {
    return `https://player.kick.com/${encodeURIComponent(path[0])}?autoplay=false&muted=true`;
  }

  return null;
}
