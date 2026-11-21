"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AdminUserToggle } from "@/components/admin/admin-user-toggle";
import { AdminDeleteUserButton } from "@/components/admin/admin-delete-user-button";
import { LegacyHdToggle } from "@/components/admin/legacy-hd-toggle";
import { useAdminUserPresence } from "@/components/admin/admin-presence-provider";
import { notifyBillingSummaryChanged } from "@/hooks/use-billing-summary";
import { PRESENCE_HEARTBEAT_MS, PRESENCE_TIMEOUT_MS } from "@/lib/user-presence";

type Plan = "free" | "pro" | "scale";
type Interval = "month" | "year";

interface AdminUserCardProps {
  user: {
    id: string;
    email: string;
    name: string;
    isAdmin: boolean;
    plan: string;
    subscriptionStatus: string;
    subscriptionProvider: string | null;
    billingPeriodStart: Date | null;
    billingPeriodEnd: Date | null;
    legacyHd: boolean;
  };
  taskCount: number;
  selected: boolean;
  isCurrentUser: boolean;
  minutesUsed: number;
  joinedLabel: string;
  planExpiresLabel?: string;
}

function isPlan(value: unknown): value is Plan {
  return value === "free" || value === "pro" || value === "scale";
}

function isInterval(value: string): value is Interval {
  return value === "month" || value === "year";
}

function initialInterval(start: Date | null, end: Date | null): Interval {
  return start && end && end.getTime() - start.getTime() > 300 * 86_400_000
    ? "year"
    : "month";
}

function formatElapsedTime(milliseconds: number) {
  const totalSeconds = Math.floor(Math.max(0, milliseconds) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}

export function AdminUserCard({
  user,
  taskCount,
  selected,
  isCurrentUser,
  minutesUsed,
  joinedLabel,
  planExpiresLabel,
}: AdminUserCardProps) {
  const t = useTranslations("admin");
  const router = useRouter();
  const currentPlan: Plan = isPlan(user.plan) ? user.plan : "free";
  const currentInterval = initialInterval(user.billingPeriodStart, user.billingPeriodEnd);
  const planColorClass = currentPlan === "pro"
    ? "border-emerald-500/70 bg-emerald-500/5"
    : currentPlan === "scale"
      ? "border-blue-500/70 bg-blue-500/5"
      : "border-red-500/70 bg-red-500/5";
  const [selectedPlan, setSelectedPlan] = useState<Plan>(currentPlan);
  const [interval, setInterval] = useState<Interval>(currentInterval);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const presence = useAdminUserPresence(user.id);
  const [now, setNow] = useState(Date.now());
  const activeSince = presence ? Date.parse(presence.activeSince) : null;
  const timerDeadline = presence ? Date.parse(presence.lastSeenAt) + PRESENCE_HEARTBEAT_MS : now;
  useEffect(() => {
    if (activeSince === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [activeSince]);
  const active = presence !== null && now - Date.parse(presence.lastSeenAt) <= PRESENCE_TIMEOUT_MS;
  const hasChanges = selectedPlan !== currentPlan || (selectedPlan !== "free" && interval !== currentInterval);

  const saveChanges = async () => {
    setError(null);
    setIsSaving(true);
    try {
      const response = await fetch(`/api/admin/users/${user.id}/plan`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: selectedPlan, interval }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.error === "EXTERNAL_SUBSCRIPTION_ACTIVE") {
          throw new Error(t("users.externalSubscriptionActive"));
        }
        throw new Error(data.error || t("users.planUpdateFailed"));
      }
      if (isCurrentUser) notifyBillingSummaryChanged();
      router.refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t("users.planUpdateFailed"));
    } finally {
      setIsSaving(false);
    }
  };

  const categoryClass = "min-w-0 rounded-lg bg-muted/25 p-3 sm:p-4";
  const categoryTitleClass = "mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground";

  return (
    <article className={`rounded-xl border p-3 sm:p-4 ${planColorClass} ${selected ? "ring-2 ring-foreground/30" : ""}`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <section className={categoryClass} aria-labelledby={`user-category-${user.id}`}>
          <h3 id={`user-category-${user.id}`} className={categoryTitleClass}>{t("columns.user")}</h3>
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 break-words text-sm font-semibold">{user.name || t("unnamedUser")}</p>
            {user.isAdmin && <Badge className="bg-foreground text-background">{t("users.adminBadge")}</Badge>}
          </div>
          <p className="mt-1 break-all text-xs text-muted-foreground">{user.email}</p>
          <p className="mt-2 text-xs text-muted-foreground">{joinedLabel}</p>
          <p className="mt-1 flex items-center gap-1.5 text-xs font-medium tabular-nums text-foreground/80">
            {active ? (
              <>
                <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden />
                {t("users.activeTime", { duration: formatElapsedTime(Math.min(now, timerDeadline) - (activeSince ?? now)) })}
              </>
            ) : (
              t("users.offline")
            )}
          </p>
        </section>

        <section className={categoryClass} aria-labelledby={`plan-category-${user.id}`}>
          <h3 id={`plan-category-${user.id}`} className={categoryTitleClass}>{t("columns.plan")}</h3>
          <label className="sr-only" htmlFor={`user-plan-${user.id}`}>{t("users.selectPlan")}</label>
          <select
            id={`user-plan-${user.id}`}
            value={selectedPlan}
            onChange={(event) => {
              if (isPlan(event.target.value)) setSelectedPlan(event.target.value);
            }}
            disabled={isSaving}
            className="h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="free">{t("users.freePlan")}</option>
            <option value="pro">{t("users.proPlan")}</option>
            <option value="scale">{t("users.creatorPlan")}</option>
          </select>
          {selectedPlan !== "free" && (
            <>
              <label className="sr-only" htmlFor={`user-plan-interval-${user.id}`}>{t("users.planInterval")}</label>
              <select
                id={`user-plan-interval-${user.id}`}
                value={interval}
                onChange={(event) => {
                  if (isInterval(event.target.value)) setInterval(event.target.value);
                }}
                disabled={isSaving}
                className="mt-2 h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="month">{t("users.monthly")}</option>
                <option value="year">{t("users.yearly")}</option>
              </select>
            </>
          )}
          {user.plan !== "free" && (
            <p className="mt-2 break-words text-xs text-muted-foreground">
              {user.subscriptionStatus}{user.subscriptionProvider ? ` · ${user.subscriptionProvider}` : ""}
            </p>
          )}
          {planExpiresLabel && <p className="mt-1 text-xs text-muted-foreground">{planExpiresLabel}</p>}
          {user.legacyHd && <Badge className="mt-2" variant="outline">{t("users.legacyBadge")}</Badge>}
        </section>

        <section className={categoryClass} aria-labelledby={`tasks-category-${user.id}`}>
          <h3 id={`tasks-category-${user.id}`} className={categoryTitleClass}>{t("columns.tasks")}</h3>
          <Link
            href={`/admin?user=${encodeURIComponent(user.id)}#user-task-explorer`}
            className="inline-flex min-h-10 w-full cursor-pointer items-center justify-center rounded-md border px-3 text-sm font-semibold tabular-nums underline-offset-4 hover:bg-muted hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("users.viewTasks", { email: user.email })}
            aria-current={selected ? "true" : undefined}
          >
            {t("users.taskCount", { count: taskCount })}
          </Link>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("users.minutesUsed", { minutes: minutesUsed })}
          </p>
        </section>

        <section className={categoryClass} aria-labelledby={`actions-category-${user.id}`}>
          <h3 id={`actions-category-${user.id}`} className={categoryTitleClass}>{t("columns.action")}</h3>
          <div className="flex flex-col items-stretch gap-2">
            <AdminUserToggle userId={user.id} isAdmin={user.isAdmin} isCurrentUser={isCurrentUser} />
            {(user.plan === "pro" || user.legacyHd) && (
              <LegacyHdToggle userId={user.id} legacyHd={user.legacyHd} />
            )}
            <Button className="w-full" variant="outline" onClick={saveChanges} disabled={isSaving || !hasChanges}>
              {isSaving ? t("savingDots") : t("users.saveChanges")}
            </Button>
            {!isCurrentUser && <AdminDeleteUserButton userId={user.id} email={user.email} />}
          </div>
          {error && <p role="alert" className="mt-2 break-words text-xs text-red-600">{error}</p>}
        </section>
      </div>
    </article>
  );
}
