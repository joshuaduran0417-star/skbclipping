"use client";

import { useCallback, useEffect, useState } from "react";

export interface BillingSummary {
  monetization_enabled: boolean;
  plan: string;
  profile_plan?: string;
  profile_subscription_status?: string | null;
  profile_subscription_provider?: string | null;
  subscription_status: string;
  subscription_provider?: string | null;
  subscription_expires_at?: string | null;
  cancel_at?: string | null;
  period_end?: string | null;
  usage_count: number;
  /** Legacy per-task cap; plans are metered in minutes, so this is null for them. */
  usage_limit: number | null;
  remaining: number | null;
  /** Minutes of source video charged this month. */
  usage_minutes?: number;
  minute_limit?: number | null;
  remaining_minutes?: number | null;
  /** Short side in pixels of delivered clips (720 or 1080); null when uncapped. */
  output_short_side?: number | null;
  legacy_hd?: boolean;
  billing_interval?: "month" | "year";
  can_schedule_posts?: boolean;
  can_create_task: boolean;
  upgrade_required: boolean;
  reason: string | null;
  max_youtube_duration_seconds?: number;
  max_upload_duration_seconds?: number;
  /** Configured upload size cap in bytes. */
  max_upload_bytes?: number;
}

// One in-flight request shared by the shell and the page it wraps.
let pending: Promise<BillingSummary | null> | null = null;
export const BILLING_SUMMARY_CHANGED_EVENT = "billing-summary:changed";

function loadBillingSummary() {
  if (!pending) {
    const request = fetch("/api/tasks/billing-summary", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<BillingSummary>) : null))
      .catch(() => null);
    pending = request;
    void request.then(() => {
      setTimeout(() => {
        if (pending === request) pending = null;
      }, 5_000);
    });
  }
  return pending;
}

export function notifyBillingSummaryChanged() {
  pending = null;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(BILLING_SUMMARY_CHANGED_EVENT));
  }
}

export function useBillingSummary(enabled: boolean) {
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () => {
      void loadBillingSummary().then((data) => { if (!cancelled) setSummary(data); });
    };
    load();
    window.addEventListener(BILLING_SUMMARY_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(BILLING_SUMMARY_CHANGED_EVENT, load);
    };
  }, [enabled]);
  const update = useCallback((patch: Partial<BillingSummary>) => {
    setSummary((current) => (current ? { ...current, ...patch } : current));
  }, []);
  return [summary, update] as const;
}
