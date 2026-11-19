import { notFound } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { isFeatureOn, parseFeatureFlags } from "@/lib/feature-flags";
import { noIndexMetadata } from "@/lib/seo";
import { fetchBackend } from "@/server/backend-api";
import { getServerSession } from "@/server/session";

export const metadata = noIndexMetadata;

// Looks like a missing page to anyone without the flag, decided on the server before anything renders.
export default async function GamingLayout({ children }: { children: React.ReactNode }) {
  let allowed = false;
  try {
    const session = await getServerSession();
    const userId = session?.user?.id;
    if (userId) {
      const response = await fetchBackend("/feature-flags", { method: "GET", userId, cache: "no-store" });
      allowed = response.ok && isFeatureOn(parseFeatureFlags(await response.json()), "gaming");
    }
  } catch {
    allowed = false;
  }
  if (!allowed) notFound();
  return <AppShell>{children}</AppShell>;
}
