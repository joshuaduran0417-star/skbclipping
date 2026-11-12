import { NextResponse } from "next/server";
import { getPrismaClient } from "@/server/prisma";
import { getServerSession } from "@/server/session";

const EXTERNAL_PROVIDERS = ["stripe", "apple"];
const ACTIVE_STATUSES = ["active", "trialing", "past_due"];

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

function addMonths(date: Date, months: number): Date {
  const end = new Date(date);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const adminCheck = await requireAdmin();
    if (adminCheck.error) {
      return adminCheck.error;
    }

    const { id } = await params;
    const body = await request.json().catch(() => null);
    const plan = (body as { plan?: unknown } | null)?.plan;
    const interval = (body as { interval?: unknown } | null)?.interval;
    if (
      plan !== "free" &&
      plan !== "pro" &&
      plan !== "scale"
    ) {
      return NextResponse.json({ error: "Unknown plan" }, { status: 400 });
    }
    if (interval !== "month" && interval !== "year") {
      return NextResponse.json({ error: "Unknown billing interval" }, { status: 400 });
    }

    const prisma = getPrismaClient();
    const user = await prisma.user.findUnique({
      where: { id },
      select: { subscription_provider: true, subscription_status: true },
    });
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (
      user.subscription_provider &&
      EXTERNAL_PROVIDERS.includes(user.subscription_provider) &&
      ACTIVE_STATUSES.includes(user.subscription_status)
    ) {
      return NextResponse.json(
        { error: "EXTERNAL_SUBSCRIPTION_ACTIVE" },
        { status: 409 },
      );
    }

    const now = new Date();
    const periodEnd = plan === "free" ? null : addMonths(now, interval === "year" ? 12 : 1);
    const result = await prisma.user.updateMany({
      where: {
        id,
        OR: [
          { subscription_provider: null },
          { subscription_provider: { notIn: EXTERNAL_PROVIDERS } },
          {
            AND: [
              { subscription_provider: { in: EXTERNAL_PROVIDERS } },
              { subscription_status: { notIn: ACTIVE_STATUSES } },
            ],
          },
        ],
      },
      data: {
        plan,
        subscription_status: plan === "free" ? "inactive" : "active",
        subscription_provider: plan === "free" ? null : "admin",
        billing_period_start: plan === "free" ? null : now,
        billing_period_end: periodEnd,
        trial_ends_at: null,
        subscription_cancel_at: null,
        stripe_subscription_id: null,
        pending_plan: null,
        pending_plan_invoice_id: null,
        legacy_hd: false,
      },
    });

    if (result.count === 0) {
      return NextResponse.json(
        { error: "EXTERNAL_SUBSCRIPTION_ACTIVE" },
        { status: 409 },
      );
    }

    console.info("Admin changed user plan", {
      adminId: adminCheck.session.user.id,
      userId: id,
      plan,
      interval: plan === "free" ? null : interval,
      periodEnd,
    });
    return NextResponse.json({ user: { id, plan, subscription_provider: plan === "free" ? null : "admin", period_end: periodEnd } });
  } catch (error) {
    console.error("Failed to update user plan:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
