import { NextResponse } from "next/server";

import { MAINTENANCE_SETTING_KEYS } from "@/lib/maintenance";
import { getPrismaClient } from "@/server/prisma";
import { getServerSession } from "@/server/session";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  try {
    const session = await getServerSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!Boolean((session.user as { is_admin?: boolean }).is_admin)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { key } = await params;
    if (!(MAINTENANCE_SETTING_KEYS as readonly string[]).includes(key)) {
      return NextResponse.json({ error: "Maintenance setting not found" }, { status: 404 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Send enabled as a boolean" }, { status: 400 });
    }
    const values = body as Record<string, unknown>;
    const enabled = values.enabled;
    if (typeof enabled !== "boolean" || Object.keys(values).some((field) => field !== "enabled")) {
      return NextResponse.json({ error: "Send enabled as a boolean" }, { status: 400 });
    }

    const result = await getPrismaClient().siteMaintenance.updateMany({
      where: { key },
      data: { enabled, updated_by: session.user.id },
    });
    if (result.count === 0) {
      return NextResponse.json({ error: "Maintenance setting not found" }, { status: 404 });
    }

    console.info("Admin changed a maintenance setting", {
      adminId: session.user.id,
      key,
      enabled,
    });
    return NextResponse.json({ setting: { key, enabled } });
  } catch (error) {
    console.error("Failed to update maintenance setting:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
