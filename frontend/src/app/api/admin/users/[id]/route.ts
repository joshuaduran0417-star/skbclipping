import { NextResponse } from "next/server";
import { cancelActiveWork, prepareAccountDeletion, StripeCancelError } from "@/server/account-deletion";
import { getPrismaClient } from "@/server/prisma";
import { getServerSession } from "@/server/session";

const APPLE_ACTIVE_STATUSES = ["active", "trialing", "past_due", "unpaid"];

async function requireAdmin() {
  const session = await getServerSession();
  if (!session?.user?.id) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  if (!(session.user as { is_admin?: boolean }).is_admin) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  return { session };
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const adminCheck = await requireAdmin();
    if (adminCheck.error) {
      return adminCheck.error;
    }

    const { id } = await params;
    const adminId = adminCheck.session.user.id;
    if (id === adminId) {
      return NextResponse.json({ error: "CANNOT_DELETE_SELF" }, { status: 400 });
    }

    const prisma = getPrismaClient();
    const user = await prisma.user.findUnique({
      where: { id },
      select: { email: true, is_admin: true, subscription_provider: true, subscription_status: true },
    });
    if (!user) {
      return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
    }

    const body = await request.json().catch(() => null);
    const confirmEmail = (body as { confirmEmail?: unknown } | null)?.confirmEmail;
    if (
      typeof confirmEmail !== "string" ||
      confirmEmail.trim().toLowerCase() !== user.email.trim().toLowerCase()
    ) {
      return NextResponse.json({ error: "EMAIL_MISMATCH" }, { status: 400 });
    }

    if (user.is_admin && (await prisma.user.count({ where: { is_admin: true } })) <= 1) {
      return NextResponse.json({ error: "LAST_ADMIN" }, { status: 409 });
    }

    const warnings: string[] = [];
    if (user.subscription_provider === "apple" && APPLE_ACTIVE_STATUSES.includes(user.subscription_status)) {
      warnings.push("APP_STORE_SUBSCRIPTION_ACTIVE");
    }

    try {
      await prepareAccountDeletion(id, { cancelStripe: true });
    } catch (error) {
      if (error instanceof StripeCancelError) {
        return NextResponse.json({ error: "STRIPE_CANCEL_FAILED" }, { status: 502 });
      }
      throw error;
    }

    await cancelActiveWork(id);
    await prisma.user.delete({ where: { id } });

    console.info("Admin deleted user", { adminId, targetId: id });
    return NextResponse.json({ deleted: true, warnings });
  } catch (error) {
    console.error("Failed to delete user:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
