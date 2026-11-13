"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { ADMIN_PRESENCE_POLL_MS } from "@/lib/user-presence";

export interface AdminUserPresence {
  activeSince: string;
  lastSeenAt: string;
}

type PresenceMap = Record<string, AdminUserPresence>;
const AdminPresenceContext = createContext<PresenceMap>({});

export function AdminPresenceProvider({ children }: { children: React.ReactNode }) {
  const [presences, setPresences] = useState<PresenceMap>({});

  useEffect(() => {
    let disposed = false;
    let loading = false;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const response = await fetch("/api/admin/user-presence", { cache: "no-store" });
        if (!response.ok) throw new Error(`Presence request failed (${response.status})`);
        const result = await response.json() as { presences: Array<AdminUserPresence & { userId: string }> };
        if (!disposed) {
          setPresences(Object.fromEntries(result.presences.map(({ userId, ...presence }) => [userId, presence])));
        }
      } catch (error) {
        console.error("Could not refresh active user presence", error);
      } finally {
        loading = false;
      }
    };

    void refresh();
    const timer = window.setInterval(() => void refresh(), ADMIN_PRESENCE_POLL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, []);

  return <AdminPresenceContext.Provider value={presences}>{children}</AdminPresenceContext.Provider>;
}

export function useAdminUserPresence(userId: string) {
  return useContext(AdminPresenceContext)[userId] ?? null;
}
