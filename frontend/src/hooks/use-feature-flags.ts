"use client";

import { useEffect, useState } from "react";
import { parseFeatureFlags, type FeatureFlags } from "@/lib/feature-flags";

// One request per page load, shared by the shell and the pages it wraps.
let pending: Promise<FeatureFlags> | null = null;

function loadFeatureFlags(): Promise<FeatureFlags> {
  if (pending) return pending;
  const request: Promise<FeatureFlags> = fetch("/api/feature-flags", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) {
        if (pending === request) pending = null;
        return {};
      }
      return parseFeatureFlags(await response.json());
    })
    .catch(() => {
      if (pending === request) pending = null;
      return {};
    });
  pending = request;
  return request;
}

/** Evaluated feature flags for the signed-in user (null while loading or disabled). */
export function useFeatureFlags(enabled = true): FeatureFlags | null {
  const [flags, setFlags] = useState<FeatureFlags | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void loadFeatureFlags().then((value) => {
      if (!cancelled) setFlags(value);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return enabled ? flags : null;
}

export function resetFeatureFlagsCache(): void {
  pending = null;
}
