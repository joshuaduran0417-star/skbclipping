export const MAINTENANCE_SECTION_KEYS = [
  "create",
  "live",
  "library",
  "social",
  "analytics",
  "agents",
  "api",
  "settings",
  "editor",
] as const;

export const MAINTENANCE_SETTING_KEYS = ["global", ...MAINTENANCE_SECTION_KEYS] as const;

export type MaintenanceSection = (typeof MAINTENANCE_SECTION_KEYS)[number];
export type MaintenanceSettingKey = (typeof MAINTENANCE_SETTING_KEYS)[number];

export function isMaintenanceSettingKey(key: string): key is MaintenanceSettingKey {
  return (MAINTENANCE_SETTING_KEYS as readonly string[]).includes(key);
}

const MAINTENANCE_BYPASS_PATHS = new Set([
  "/sign-in",
  "/forgot-password",
  "/reset-password",
]);

function isPathOrSubpath(pathname: string, root: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`);
}

export function isMaintenanceBypassPath(pathname: string | null): boolean {
  return MAINTENANCE_BYPASS_PATHS.has(pathname ?? "");
}

export function getMaintenanceSections(pathname: string | null): MaintenanceSection[] {
  if (!pathname) return [];

  if (
    isPathOrSubpath(pathname, "/editor") ||
    /^\/tasks\/[^/]+\/edit(?:\/|$)/.test(pathname)
  ) return ["editor"];
  if (isPathOrSubpath(pathname, "/create") || pathname === "/") return ["create"];
  if (isPathOrSubpath(pathname, "/live")) return ["live"];
  if (
    isPathOrSubpath(pathname, "/library") ||
    isPathOrSubpath(pathname, "/list") ||
    isPathOrSubpath(pathname, "/tasks")
  ) return ["library"];
  if (
    isPathOrSubpath(pathname, "/settings/social") ||
    isPathOrSubpath(pathname, "/social")
  ) return ["social"];
  if (isPathOrSubpath(pathname, "/settings/api-keys")) return ["api", "agents"];
  if (isPathOrSubpath(pathname, "/api-keys")) return ["api"];
  if (isPathOrSubpath(pathname, "/analytics")) return ["analytics"];
  if (isPathOrSubpath(pathname, "/agents")) return ["agents"];
  if (isPathOrSubpath(pathname, "/settings")) return ["settings"];

  return [];
}

export function getMaintenanceSection(pathname: string | null): MaintenanceSection | null {
  return getMaintenanceSections(pathname)[0] ?? null;
}

export function shouldShowMaintenance({
  globalEnabled,
  sectionEnabled,
  pathname,
  isAdmin,
  isAuthenticated,
}: {
  globalEnabled: boolean;
  sectionEnabled: boolean;
  pathname: string | null;
  isAdmin: boolean;
  isAuthenticated: boolean;
}): boolean {
  const sectionApplies = sectionEnabled && !(pathname === "/" && !isAuthenticated);
  return (globalEnabled || sectionApplies) && !isAdmin && !isMaintenanceBypassPath(pathname);
}
