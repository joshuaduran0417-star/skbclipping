import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { PRESENCE_TIMEOUT_MS } from "@/lib/user-presence";
import { getServerSession } from "@/server/session";

export async function POST() {
  const session = await getServerSession();
  const userId = session?.user?.id;
  const sessionId = session?.session?.id;
  if (!userId || !sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  try {
    const presence = await prisma.userPresence.findUnique({
      where: { sessionId },
      select: { lastSeenAt: true },
    });

    if (presence && now.getTime() - presence.lastSeenAt.getTime() <= PRESENCE_TIMEOUT_MS) {
      await prisma.userPresence.update({
        where: { sessionId },
        data: { lastSeenAt: now },
      });
    } else {
      await prisma.userPresence.upsert({
        where: { sessionId },
        create: { sessionId, userId, activeSince: presence ? now : session.session.createdAt, lastSeenAt: now },
        update: { userId, activeSince: now, lastSeenAt: now },
      });
    }

    return NextResponse.json({ active: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to update user presence", error);
    return NextResponse.json({ error: "Unable to update presence" }, { status: 500 });
  }
}

export async function DELETE() {
  const session = await getServerSession();
  const sessionId = session?.session?.id;
  if (!session?.user?.id || !sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await prisma.userPresence.deleteMany({ where: { sessionId } });
    return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to clear user presence", error);
    return NextResponse.json({ error: "Unable to clear presence" }, { status: 500 });
  }
}
