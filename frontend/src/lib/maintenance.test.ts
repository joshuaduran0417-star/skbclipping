import { describe, expect, it } from "vitest";

import { isMaintenanceBypassPath, shouldShowMaintenance } from "./maintenance";

describe("shouldShowMaintenance", () => {
  it("does not gate the site when maintenance mode is disabled", () => {
    expect(shouldShowMaintenance({ enabled: false, pathname: "/", isAdmin: false })).toBe(false);
  });

  it("allows administrators and the authentication recovery pages", () => {
    expect(shouldShowMaintenance({ enabled: true, pathname: "/library", isAdmin: true })).toBe(false);
    for (const pathname of ["/sign-in", "/forgot-password", "/reset-password"]) {
      expect(isMaintenanceBypassPath(pathname)).toBe(true);
      expect(shouldShowMaintenance({ enabled: true, pathname, isAdmin: false })).toBe(false);
    }
  });

  it("gates all other requests, including when the path header is missing", () => {
    expect(shouldShowMaintenance({ enabled: true, pathname: "/", isAdmin: false })).toBe(true);
    expect(shouldShowMaintenance({ enabled: true, pathname: null, isAdmin: false })).toBe(true);
  });
});
