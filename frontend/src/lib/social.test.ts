import { getTikTokViewTrend, socialProviderStatusKey } from "./social";
import type { SocialProviderStatus } from "./social";

describe("social provider setup status", () => {
  const tiktok: SocialProviderStatus = {
    provider: "tiktok" as const,
    display_name: "TikTok",
    configured: false,
    supported_privacy_levels: ["public", "private"],
    setup_hint: "Set TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET.",
  };

  it("distinguishes missing server setup from rollout and paused states", () => {
    expect(socialProviderStatusKey(tiktok, true)).toBe("setupNeeded");
    expect(socialProviderStatusKey(tiktok, false)).toBe("comingSoon");
    expect(socialProviderStatusKey({ ...tiktok, paused: true }, true)).toBe("paused");
    expect(socialProviderStatusKey({ ...tiktok, configured: true }, true)).toBeNull();
  });
});

describe("TikTok weekly view trend", () => {
  it("detects a meaningful drop between measured weeks", () => {
    const days = Array.from({ length: 14 }, (_, index) => ({
      by_provider: { tiktok: index < 7 ? 100 : 70 },
    }));

    expect(getTikTokViewTrend(days)).toEqual({ status: "falling", changePercent: -30 });
  });

  it("waits for at least three measured days in both weeks", () => {
    const days = Array.from({ length: 14 }, (_, index) => ({
      by_provider: index === 0 ? { tiktok: 100 } : {},
    }));

    expect(getTikTokViewTrend(days)).toEqual({ status: "insufficient", changePercent: null });
  });

  it("reports views growing from a zero-view baseline without an infinite percentage", () => {
    const days = Array.from({ length: 14 }, (_, index) => ({
      by_provider: { tiktok: index < 7 ? 0 : 20 },
    }));

    expect(getTikTokViewTrend(days)).toEqual({ status: "rising", changePercent: null });
  });
});
