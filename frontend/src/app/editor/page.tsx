"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, Film, Scissors } from "lucide-react";

import { FeatureTourHost } from "@/components/feature-tour";
import { PageError, PageLoading } from "@/components/app/page-state";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/auth-client";
import { fetchGenerations, type GenerationSummary } from "@/lib/generations";

export default function EditorPage() {
  const t = useTranslations("editor");
  const locale = useLocale();
  const { data: session, isPending } = useSession();
  const userId = session?.user?.id;
  const [generations, setGenerations] = useState<GenerationSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadGenerations = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setGenerations(await fetchGenerations());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : t("errors.load"));
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (isPending) return;
    if (!userId) {
      setGenerations([]);
      setIsLoading(false);
      return;
    }
    void loadGenerations();
  }, [isPending, loadGenerations, userId]);

  const editableGenerations = useMemo(
    () => generations.filter((generation) => generation.status === "completed" && generation.clips_count > 0),
    [generations],
  );

  if (isPending || isLoading) return <PageLoading />;
  if (!userId) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-24 text-center">
        <h1 className="font-display text-3xl font-bold tracking-tight">{t("hub.title")}</h1>
        <p className="mt-3 text-muted-foreground">{t("hub.signInDescription")}</p>
        <Button asChild className="mt-6">
          <Link href="/sign-in">{t("hub.signIn")}</Link>
        </Button>
      </main>
    );
  }
  if (error) return <PageError message={error} retry={() => void loadGenerations()} />;

  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 px-4 py-8 sm:px-8 md:py-10">
      <FeatureTourHost
        enabled={Boolean(userId)}
        busy={isLoading}
        onlyTours={["editor-hub"]}
      />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight">{t("hub.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("hub.description")}</p>
        </div>
        <Button asChild variant="outline">
          <Link href="/library">
            <Film className="size-4" aria-hidden />
            {t("hub.library")}
          </Link>
        </Button>
      </div>

      <section data-tour="editor-hub-list" className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">{t("hub.readyTitle")}</h2>
        {editableGenerations.length === 0 ? (
          <div className="rounded-2xl border bg-card p-6 text-center sm:p-8">
            <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <Scissors className="size-5" aria-hidden />
            </div>
            <h3 className="mt-4 font-display text-lg font-semibold">{t("hub.emptyTitle")}</h3>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{t("hub.emptyDescription")}</p>
            <Button asChild className="mt-5">
              <Link href="/library">
                {t("hub.library")}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </Button>
          </div>
        ) : (
          <ul className="space-y-3">
            {editableGenerations.map((generation) => (
              <li key={generation.id} className="flex flex-col gap-4 rounded-2xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                    <Film className="size-5" aria-hidden />
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold">{generation.source_title || t("editPage.untitled")}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t("hub.clipCount", { count: generation.clips_count })}
                      {" · "}
                      {new Date(generation.created_at).toLocaleDateString(locale)}
                    </p>
                  </div>
                </div>
                <Button asChild className="shrink-0">
                  <Link href={`/tasks/${generation.id}/edit`}>
                    <Scissors className="size-4" aria-hidden />
                    {t("hub.open")}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
