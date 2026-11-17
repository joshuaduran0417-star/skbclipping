import { describe, expect, it } from "vitest";

import {
  getMaintenanceSection,
  getMaintenanceSections,
  isMaintenanceBypassPath,
  shouldShowMaintenance,
} from "./maintenance";

describe("getMaintenanceSection", () => {
  it.each([
    ["/", "create"],
    ["/create", "create"],
    ["/live/session-1", "live"],
    ["/library", "library"],
    ["/tasks/task-1", "library"],
    ["/tasks/task-1/edit", "editor"],
    ["/editor", "editor"],
    ["/settings/social", "social"],
    ["/analytics", "analytics"],
    ["/agents", "agents"],
    ["/settings/api-keys", "api"],
    ["/settings/account", "settings"],
    ["/sign-in", null],
  ] as const)("maps %s to %s maintenance", (pathname, section) => {
    expect(getMaintenanceSection(pathname)).toBe(section);
  });

  it("applies either API or Agents maintenance to their shared navigation destination", () => {
    expect(getMaintenanceSections("/settings/api-keys")).toEqual(["api", "agents"]);
  });
});

describe("shouldShowMaintenance", () => {
  const options = {
    globalEnabled: false,
    sectionEnabled: false,
    pathname: "/",
    isAdmin: false,
    isAuthenticated: false,
  };

  it("does not gate the site when maintenance is disabled", () => {
    expect(shouldShowMaintenance(options)).toBe(false);
  });

  it("allows administrators and authentication recovery pages", () => {
    expect(shouldShowMaintenance({ ...options, globalEnabled: true, isAdmin: true })).toBe(false);
    for (const pathname of ["/sign-in", "/forgot-password", "/reset-password"]) {
      expect(isMaintenanceBypassPath(pathname)).toBe(true);
      expect(shouldShowMaintenance({ ...options, globalEnabled: true, pathname })).toBe(false);
    }
  });

  it("gates the whole site and individual sections for non-admins", () => {
    expect(shouldShowMaintenance({ ...options, globalEnabled: true })).toBe(true);
    expect(shouldShowMaintenance({
      ...options,
      sectionEnabled: true,
      pathname: "/live",
      isAuthenticated: true,
    })).toBe(true);
  });

  it("keeps the public landing page available when only Create is under maintenance", () => {
    expect(shouldShowMaintenance({ ...options, sectionEnabled: true })).toBe(false);
    expect(shouldShowMaintenance({
      ...options,
      sectionEnabled: true,
      globalEnabled: true,
    })).toBe(true);
  });

  it("fails closed when the global maintenance path is missing", () => {
    expect(shouldShowMaintenance({
      ...options,
      globalEnabled: true,
      pathname: null,
    })).toBe(true);
  });
});

describe("edge cases", () => {
  it("B6: / without session is not gated by a section, with session it is", () => {
    const base = {
      globalEnabled: false,
      sectionEnabled: true,
      pathname: "/",
      isAdmin: false,
    };
    expect(shouldShowMaintenance({ ...base, isAuthenticated: false })).toBe(false);
    expect(shouldShowMaintenance({ ...base, isAuthenticated: true })).toBe(true);
  });

  it("B9: missing pathname with global active shows maintenance for non-admins", () => {
    expect(getMaintenanceSections(null)).toEqual([]);
    expect(shouldShowMaintenance({
      globalEnabled: true,
      sectionEnabled: false,
      pathname: null,
      isAdmin: false,
      isAuthenticated: false,
    })).toBe(true);
  });
});
