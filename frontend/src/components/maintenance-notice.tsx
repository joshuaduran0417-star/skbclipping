import { ArrowRight, Clock3, Wrench } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { SignIn } from "@/components/auth/sign-in";

export async function MaintenanceNotice() {
  const t = await getTranslations("maintenance");

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#080910] px-5 py-12 text-white">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(139,92,246,0.17),transparent_58%)]" />
      <section className="relative w-full max-w-xl rounded-3xl border border-white/10 bg-white/[0.04] p-7 shadow-2xl shadow-black/30 sm:p-10">
        <div className="mb-8 flex size-14 items-center justify-center rounded-2xl border border-amber-300/20 bg-amber-300/10 text-amber-200">
          <Wrench aria-hidden className="size-7" />
        </div>
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-amber-200/15 bg-amber-200/[0.07] px-3 py-1.5 text-xs font-medium text-amber-100">
          <Clock3 aria-hidden className="size-3.5" />
          {t("status")}
        </div>
        <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
          {t("title")}
        </h1>
        <p className="mt-4 max-w-lg text-base leading-7 text-white/65">
          {t("description")}
        </p>
        <details className="group mt-8">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-white/90">
            {t("adminSignIn")}
            <ArrowRight aria-hidden className="size-4 transition-transform group-open:rotate-90" />
          </summary>
          <div className="mt-5 rounded-2xl border border-white/10 bg-black/20 p-5 text-foreground sm:p-6">
            <SignIn />
          </div>
        </details>
      </section>
    </main>
  );
}
