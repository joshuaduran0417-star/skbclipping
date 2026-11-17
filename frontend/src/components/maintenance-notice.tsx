import Image from "next/image";
import { ArrowRight, Clock3, Wrench } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { SignIn } from "@/components/auth/sign-in";
import type { MaintenanceSection } from "@/lib/maintenance";

export async function MaintenanceNotice({
  section,
}: {
  section: MaintenanceSection | "global";
}) {
  const t = await getTranslations("maintenance");
  const isGlobal = section === "global";
  const sectionName = isGlobal ? "" : t(`sections.${section}`);

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-canvas px-4 py-10 text-foreground">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(225,29,46,0.12),transparent_60%)]" />
      <section className="relative w-full max-w-lg rounded-3xl border border-border bg-card/95 p-6 text-center shadow-2xl shadow-black/20 backdrop-blur sm:p-9">
        <div className="mb-7 flex items-center justify-center gap-2.5">
          <Image src="/logo.png" alt="" width={28} height={28} className="size-7 rounded-sm" />
          <span className="font-display text-sm font-bold tracking-tight">SKUBI CLIPPING</span>
        </div>
        <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl border border-brand/25 bg-brand/10 text-brand">
          <Wrench aria-hidden className="size-6" />
        </div>
        <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-brand/20 bg-brand/10 px-3 py-1.5 text-xs font-semibold text-brand">
          <Clock3 aria-hidden className="size-3.5" />
          {t("status")}
        </div>
        <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
          {isGlobal ? t("title") : t("moduleTitle", { section: sectionName })}
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-muted-foreground sm:text-base">
          {isGlobal ? t("description") : t("moduleDescription", { section: sectionName })}
        </p>
        <details className="group mx-auto mt-7 max-w-sm text-left">
          <summary className="inline-flex min-h-11 w-full cursor-pointer list-none items-center justify-between gap-2 rounded-xl border border-border bg-secondary px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-accent">
            {t("adminSignIn")}
            <ArrowRight aria-hidden className="size-4 text-brand transition-transform group-open:rotate-90" />
          </summary>
          <div className="mt-4 rounded-2xl border border-border bg-background p-5 sm:p-6">
            <SignIn />
          </div>
        </details>
      </section>
    </main>
  );
}
