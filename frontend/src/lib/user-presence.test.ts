import { describe, expect, it } from "vitest";

import {
  ADMIN_PRESENCE_POLL_MS,
  getPresenceRetryDelay,
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_RETRY_MAX_MS,
} from "./user-presence";

describe("getPresenceRetryDelay", () => {
  it("increases retry delays exponentially and caps them", () => {
    expect(getPresenceRetryDelay(PRESENCE_HEARTBEAT_MS, 0)).toBe(PRESENCE_HEARTBEAT_MS);
    expect(getPresenceRetryDelay(PRESENCE_HEARTBEAT_MS, 1)).toBe(20_000);
    expect(getPresenceRetryDelay(ADMIN_PRESENCE_POLL_MS, 2)).toBe(20_000);
    expect(getPresenceRetryDelay(PRESENCE_HEARTBEAT_MS, 10)).toBe(PRESENCE_RETRY_MAX_MS);
  });
});

describe("getPresenceRetryDelay edge cases", () => {
  it("returns the base delay when consecutiveFailures is negative", () => {
    expect(getPresenceRetryDelay(PRESENCE_HEARTBEAT_MS, -3)).toBe(PRESENCE_HEARTBEAT_MS);
  });

  it("caps at 60 seconds for very large failure counts without overflow", () => {
    expect(getPresenceRetryDelay(PRESENCE_HEARTBEAT_MS, 50)).toBe(60_000);
  });
});
