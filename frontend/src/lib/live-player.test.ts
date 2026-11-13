import { describe, expect, it } from "vitest";

import { livePlayerUrl } from "@/lib/live-player";

describe("livePlayerUrl", () => {
  it("embeds YouTube live video links", () => {
    expect(
      livePlayerUrl(
        "youtube",
        "https://www.youtube.com/live/DxgDeW-gIcU",
        "example.com",
      ),
    ).toBe("https://www.youtube-nocookie.com/embed/DxgDeW-gIcU?playsinline=1");
  });

  it("embeds YouTube live channel IDs", () => {
    expect(
      livePlayerUrl(
        "youtube",
        "https://www.youtube.com/channel/UC1234567890123456789012/live",
        "example.com",
      ),
    ).toBe(
      "https://www.youtube.com/embed/live_stream?channel=UC1234567890123456789012",
    );
  });

  it("uses the resolved broadcast ID for YouTube channel links", () => {
    expect(
      livePlayerUrl(
        "youtube",
        "https://www.youtube.com/@creator/live",
        "example.com",
        "DxgDeW-gIcU",
      ),
    ).toBe("https://www.youtube-nocookie.com/embed/DxgDeW-gIcU?playsinline=1");
  });

  it("embeds Twitch channels with the current site as the required parent", () => {
    expect(
      livePlayerUrl("twitch", "https://www.twitch.tv/Example_Channel", "example.com"),
    ).toBe(
      "https://player.twitch.tv/?channel=Example_Channel&parent=example.com&autoplay=false&muted=true",
    );
  });

  it("embeds Kick channels", () => {
    expect(
      livePlayerUrl("kick", "https://kick.com/example-channel", "example.com"),
    ).toBe(
      "https://player.kick.com/example-channel?autoplay=false&muted=true",
    );
  });

  it("does not embed unsupported or unsafe URLs", () => {
    expect(
      livePlayerUrl("twitch", "https://example.com/Example_Channel", "example.com"),
    ).toBeNull();
    expect(
      livePlayerUrl("twitch", "https://user:pass@twitch.tv/channel", "example.com"),
    ).toBeNull();
    expect(
      livePlayerUrl("youtube", "https://www.youtube.com/@creator/live", "example.com"),
    ).toBeNull();
  });
});
