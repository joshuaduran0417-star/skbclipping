import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { PRESENCE_TIMEOUT_MS } from "@/lib/user-presence";
import { getServerSession } from "@/server/session";

export async function GET() {
  const session = await getServerSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(session.user as { is_admin?: boolean }).is_admin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const now = new Date();
    const rows = await prisma.userPresence.findMany({
      where: {
        lastSeenAt: { gte: new Date(now.getTime() - PRESENCE_TIMEOUT_MS) },
        session: { expiresAt: { gt: now } },
      },
      orderBy: { activeSince: "asc" },
      select: { userId: true, activeSince: true, lastSeenAt: true },
    });
    const activeUsers = new Map<string, { activeSince: Date; lastSeenAt: Date }>();
    for (const row of rows) {
      const current = activeUsers.get(row.userId);
      if (!current) {
        activeUsers.set(row.userId, { activeSince: row.activeSince, lastSeenAt: row.lastSeenAt });
      } else if (row.lastSeenAt > current.lastSeenAt) {
        current.lastSeenAt = row.lastSeenAt;
      }
    }

    return NextResponse.json({
      presences: [...activeUsers].map(([userId, presence]) => ({
        userId,
        activeSince: presence.activeSince.toISOString(),
        lastSeenAt: presence.lastSeenAt.toISOString(),
      })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to load active user presence", error);
    return NextResponse.json({ error: "Unable to load active presence" }, { status: 500 });
  }
}
