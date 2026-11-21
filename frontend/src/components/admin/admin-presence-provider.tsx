"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_PRESENCE_POLL_MS, getPresenceRetryDelay } from "@/lib/user-presence";

export interface AdminUserPresence {
  activeSince: string;
  lastSeenAt: string;
}

type PresenceMap = Record<string, AdminUserPresence>;
const AdminPresenceContext = createContext<PresenceMap>({});

export function AdminPresenceProvider({ children }: { children: React.ReactNode }) {
  const t = useTranslations("admin");
  const [presences, setPresences] = useState<PresenceMap>({});
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let disposed = false;
    let loading = false;
    let consecutiveFailures = 0;
    let warned = false;
    let timer: number | undefined;
    const schedule = (delay: number) => {
      if (!disposed) timer = window.setTimeout(() => void refresh(), delay);
    };
    const refresh = async () => {
      if (disposed || loading) return;
      loading = true;
      let nextDelay = ADMIN_PRESENCE_POLL_MS;
      try {
        const response = await fetch("/api/admin/user-presence", { cache: "no-store" });
        if (!response.ok) throw new Error(`Presence request failed (${response.status})`);
        const result = await response.json() as { presences: Array<AdminUserPresence & { userId: string }> };
        if (!disposed) {
          setPresences(Object.fromEntries(result.presences.map(({ userId, ...presence }) => [userId, presence])));
          setUnavailable(false);
        }
        consecutiveFailures = 0;
        warned = false;
      } catch (error) {
        consecutiveFailures += 1;
        nextDelay = getPresenceRetryDelay(ADMIN_PRESENCE_POLL_MS, consecutiveFailures);
        if (!disposed) setUnavailable(true);
        if (!warned) {
          console.warn("Active user presence is unavailable; retrying", error);
          warned = true;
        }
      } finally {
        loading = false;
        schedule(nextDelay);
      }
    };

    void refresh();
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  return (
    <AdminPresenceContext.Provider value={presences}>
      {unavailable && <p role="status" className="px-4 pb-2 text-xs text-muted-foreground">{t("users.presenceUnavailable")}</p>}
      {children}
    </AdminPresenceContext.Provider>
  );
}

export function useAdminUserPresence(userId: string) {
  return useContext(AdminPresenceContext)[userId] ?? null;
}
