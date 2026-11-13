const MAINTENANCE_BYPASS_PATHS = new Set([
  "/sign-in",
  "/forgot-password",
  "/reset-password",
]);

export function isMaintenanceBypassPath(pathname: string | null): boolean {
  return MAINTENANCE_BYPASS_PATHS.has(pathname ?? "");
}

export function shouldShowMaintenance({
  enabled,
  pathname,
  isAdmin,
}: {
  enabled: boolean;
  pathname: string | null;
  isAdmin: boolean;
}): boolean {
  return enabled && !isAdmin && !isMaintenanceBypassPath(pathname);
}
