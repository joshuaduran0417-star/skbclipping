import { APIError } from "better-auth/api";
import { monetizationEnabled } from "@/lib/monetization";
import { getStripeClient } from "@/lib/stripe";
import { deactivatePromotionCode } from "@/server/affiliates";
import { fetchBackend } from "@/server/backend-api";
import { getPrismaClient } from "@/server/prisma";

// Stripe keeps billing (and retrying failed charges) in these states.
const BILLABLE_STRIPE_STATUSES = new Set(["active", "trialing", "past_due", "unpaid"]);

export const ACTIVE_STRIPE_SUBSCRIPTION_MESSAGE =
  "You have an active subscription. Cancel it from Manage Billing before deleting your account.";

export class StripeCancelError extends Error {
  constructor() {
    super("STRIPE_CANCEL_FAILED");
    this.name = "StripeCancelError";
  }
}

/**
 * Runs before Better Auth deletes a user (`user.deleteUser.beforeDelete`).
 *
 * Throws when the user still has a Stripe subscription that would keep
 * charging them. Otherwise removes the user's video sources: `sources` has no
 * user column, so the `users -> tasks` cascade would leave them orphaned.
 * Tasks, generated clips, sessions, accounts, API keys and social accounts
 * cascade from `users`.
 */
export async function prepareAccountDeletion(
  userId: string,
  options: { cancelStripe?: boolean } = {},
): Promise<void> {
  const prisma = getPrismaClient();

  if (monetizationEnabled) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        subscription_provider: true,
        subscription_status: true,
        stripe_subscription_id: true,
        subscription_cancel_at: true,
      },
    });

    // App Store subscriptions can't be cancelled by us; the dialog tells those
    // users to cancel in the App Store instead.
    if (
      user?.stripe_subscription_id &&
      user.subscription_provider !== "apple" &&
      BILLABLE_STRIPE_STATUSES.has(user.subscription_status) &&
      !user.subscription_cancel_at
    ) {
      if (!options.cancelStripe) {
        throw new APIError("BAD_REQUEST", { message: ACTIVE_STRIPE_SUBSCRIPTION_MESSAGE });
      }
      try {
        await getStripeClient().subscriptions.cancel(user.stripe_subscription_id);
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code !== "resource_missing") {
          console.error("Failed to cancel Stripe subscription", error);
          throw new StripeCancelError();
        }
      }
    }
  }

  // The affiliates row cascades away with the user; free its code in Stripe so it can be reused.
  const affiliate = await prisma.affiliate.findUnique({
    where: { user_id: userId },
    select: { stripe_promotion_code_id: true },
  });
  if (affiliate?.stripe_promotion_code_id) {
    await deactivatePromotionCode(affiliate.stripe_promotion_code_id);
  }

  // Social account rows cascade away with the user; revoke their grants at the
  // platforms first, while the backend can still decrypt the tokens.
  await revokeSocialConnections(userId);

  // Only sources no other user's task points at.
  await prisma.source.deleteMany({
    where: {
      tasks: {
        some: { user_id: userId },
        none: { user_id: { not: userId } },
      },
    },
  });
}

async function revokeSocialConnections(userId: string): Promise<void> {
  try {
    const response = await fetchBackend("/social/connections", { method: "DELETE", userId });
    if (!response.ok) {
      console.error(`Failed to revoke social connections (HTTP ${response.status})`);
    }
  } catch (error) {
    console.error("Failed to revoke social connections", error);
  }
}

const ACTIVE_TASK_STATUSES = ["pending", "queued", "processing"];
const ACTIVE_LIVE_STATUSES = new Set(["queued", "recording", "stopping"]);

/**
 * Best-effort cancellation of a user's running tasks and Live sessions before
 * an admin deletes the account. Never throws.
 */
export async function cancelActiveWork(userId: string): Promise<void> {
  try {
    const tasks = await getPrismaClient().task.findMany({
      where: { user_id: userId, status: { in: ACTIVE_TASK_STATUSES } },
      select: { id: true },
    });
    for (const task of tasks) {
      try {
        await fetchBackend(`/tasks/${task.id}/cancel`, { method: "POST", userId });
      } catch (error) {
        console.error("Failed to cancel task", error);
      }
    }
  } catch (error) {
    console.error("Failed to list active tasks", error);
  }

  try {
    const response = await fetchBackend("/live/sessions", { userId });
    const data = (await response.json()) as { sessions?: Array<{ id: string; status: string }> };
    for (const session of data.sessions ?? []) {
      if (!ACTIVE_LIVE_STATUSES.has(session.status)) continue;
      try {
        await fetchBackend(`/live/sessions/${session.id}/stop`, { method: "POST", userId });
      } catch (error) {
        console.error("Failed to stop live session", error);
      }
    }
  } catch (error) {
    console.error("Failed to list live sessions", error);
  }
}
