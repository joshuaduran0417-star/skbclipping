"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

type Plan = "free" | "pro" | "scale";
type Interval = "month" | "year";

export function AdminUserPlanControl({
  userId,
  plan,
  layout,
}: {
  userId: string;
  plan: string;
  layout: "mobile" | "desktop";
}) {
  const t = useTranslations("admin");
  const [selectedPlan, setSelectedPlan] = useState<Plan>(
    plan === "pro" || plan === "scale" ? plan : "free",
  );
  const [interval, setInterval] = useState<Interval>("month");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const controlId = `user-plan-${layout}-${userId}`;

  const handleSave = async () => {
    setError(null);
    setIsLoading(true);
    try {
      const response = await fetch(`/api/admin/users/${userId}/plan`, {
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
      router.refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t("users.planUpdateFailed"));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
      <label className="sr-only" htmlFor={controlId}>{t("users.selectPlan")}</label>
      <select
        id={controlId}
        value={selectedPlan}
        onChange={(event) => setSelectedPlan(event.target.value as Plan)}
        disabled={isLoading}
        className="h-8 w-full rounded-md border bg-background px-2 text-xs sm:w-auto sm:max-w-36"
      >
        <option value="free">{t("users.freePlan")}</option>
        <option value="pro">{t("users.proPlan")}</option>
        <option value="scale">{t("users.creatorPlan")}</option>
      </select>
      {selectedPlan !== "free" && (
        <>
          <label className="sr-only" htmlFor={`${controlId}-interval`}>{t("users.planInterval")}</label>
          <select
            id={`${controlId}-interval`}
            value={interval}
            onChange={(event) => setInterval(event.target.value as Interval)}
            disabled={isLoading}
            className="h-8 w-full rounded-md border bg-background px-2 text-xs sm:w-auto sm:max-w-36"
          >
            <option value="month">{t("users.monthly")}</option>
            <option value="year">{t("users.yearly")}</option>
          </select>
        </>
      )}
      <Button className="w-full sm:w-auto" variant="outline" size="sm" onClick={handleSave} disabled={isLoading}>
        {isLoading ? t("savingDots") : t("users.savePlan")}
      </Button>
      {error && <span role="alert" className="text-right text-xs text-red-600 sm:max-w-40">{error}</span>}
    </div>
  );
}
