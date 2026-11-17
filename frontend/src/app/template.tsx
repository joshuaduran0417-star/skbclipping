import { headers } from "next/headers";

import { MaintenanceNotice } from "@/components/maintenance-notice";
import {
  getMaintenanceSections,
  isMaintenanceBypassPath,
  shouldShowMaintenance,
  type MaintenanceSection,
} from "@/lib/maintenance";
import prisma from "@/lib/prisma";
import { getServerSession } from "@/server/session";

export default async function MaintenanceTemplate({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const requestHeaders = await headers();
  const pathname = requestHeaders.get("x-pathname");
  if (isMaintenanceBypassPath(pathname)) return children;

  const sections = getMaintenanceSections(pathname);
  let settings: Array<{ key: string; enabled: boolean }> = [];
  try {
    settings = await prisma.siteMaintenance.findMany({
      where: { key: { in: ["global", ...sections] } },
      select: { key: true, enabled: true },
    });
  } catch (error) {
    console.error("Failed to load site maintenance settings:", error);
  }

  const globalEnabled =
    process.env.MAINTENANCE_MODE === "true" ||
    settings.some((setting) => setting.key === "global" && setting.enabled);
  const activeSection = sections.find((section) =>
    settings.some((setting) => setting.key === section && setting.enabled),
  );
  const sectionEnabled = Boolean(activeSection);

  if (!globalEnabled && !sectionEnabled) return children;

  let session: Awaited<ReturnType<typeof getServerSession>> = null;
  try {
    session = await getServerSession();
  } catch (error) {
    console.error("Failed to load session for site maintenance:", error);
  }
  const isAuthenticated = Boolean(session?.user);
  const isAdmin = Boolean((session?.user as { is_admin?: boolean } | undefined)?.is_admin);
  const showMaintenance = shouldShowMaintenance({
    globalEnabled,
    sectionEnabled,
    pathname,
    isAdmin,
    isAuthenticated,
  });

  if (!showMaintenance) return children;

  const maintenanceSection: MaintenanceSection | "global" =
    globalEnabled ? "global" : activeSection ?? "global";
  return <MaintenanceNotice section={maintenanceSection} />;
}
