"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle, ArrowDownToLine, ArrowLeft, LoaderCircle, Radio, Square, Sparkles } from "lucide-react";
import { AppShell } from "@/components/app/app-shell";
import { FeatureTourHost } from "@/components/feature-tour";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSession } from "@/lib/auth-client";

type LiveClip = {
  id: string;
  hook_title?: string | null;
  text?: string | null;
  duration: number;
  virality_score?: number;
  video_url?: string;
};

type LiveTask = {
  id: string;
  status: string;
  clips?: LiveClip[];
};

type LiveSegment = {
  id: string;
  segment_index: number;
  duration_seconds: number;
  status: string;
  error_message?: string | null;
  task?: LiveTask | null;
};

type LiveSession = {
  id: string;
  source_url: string;
  source_type: string;
  source_title?: string | null;
  status: "queued" | "recording" | "stopping" | "completed" | "error" | "cancelled";
  interval_seconds: number;
  clips_per_interval: number;
  clip_length: string;
  captured_seconds: number;
  clip_count?: number;
  error_message?: string | null;
  created_at: string;
  segments?: LiveSegment[];
};

const LIVE_TOURS = ["live-streaming"] as const;
const ACTIVE_STATES = new Set(["queued", "recording", "stopping"]);

function formatDuration(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 3600).toString().padStart(2, "0")}:${Math.floor((total % 3600) / 60).toString().padStart(2, "0")}:${(total % 60).toString().padStart(2, "0")}`;
}

async function responseError(response: Response) {
  const payload = await response.json().catch(() => null);
  const detail = payload?.detail;
  return typeof detail === "string" ? detail : detail?.message ?? `Request failed (${response.status})`;
}

export function LiveDashboard({ sessionId: sessionIdProp }: { sessionId?: string } = {}) {
  const t = useTranslations("live");
  const { data: session, isPending } = useSession();
  const router = useRouter();
  const params = useParams<{ sessionId?: string }>();
  const sessionId = sessionIdProp ?? params?.sessionId;
  const [url, setUrl] = useState("");
  const [intervalSeconds, setIntervalSeconds] = useState(300);
  const [clipsPerInterval, setClipsPerInterval] = useState(2);
  const [clipLength, setClipLength] = useState("auto");
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [selected, setSelected] = useState<LiveSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshSessions = useCallback(async () => {
    const response = await fetch("/api/live/sessions", { cache: "no-store" });
    if (!response.ok) throw new Error(await responseError(response));
    const data = (await response.json()) as { sessions: LiveSession[] };
    setSessions(data.sessions);
  }, []);

  useEffect(() => {
    if (!session?.user?.id) return;
    let active = true;
    const refresh = () => {
      void refreshSessions().catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : t("loadError"));
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [session?.user?.id, refreshSessions, t]);

  useEffect(() => {
    if (!sessionId) {
      setSelected(null);
      return;
    }
    let active = true;
    const refresh = async () => {
      const response = await fetch(`/api/live/sessions/${encodeURIComponent(sessionId)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response));
      const data = (await response.json()) as LiveSession;
      if (active) setSelected(data);
    };
    void refresh().catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : t("loadError"));
    });
    const timer = window.setInterval(() => {
      void refresh().catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : t("loadError"));
      });
    }, 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionId, t]);

  const clips = useMemo(() => {
    const items = (selected?.segments ?? []).flatMap((segment) =>
      (segment.task?.clips ?? []).map((clip) => ({
        ...clip,
        taskId: segment.task?.id ?? "",
        segmentIndex: segment.segment_index,
      })),
    );
    return items.sort((a, b) => (b.virality_score ?? 0) - (a.virality_score ?? 0));
  }, [selected]);

  async function startCapture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const response = await fetch("/api/live/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source_url: url.trim(),
          interval_seconds: intervalSeconds,
          clips_per_interval: clipsPerInterval,
          clip_length: clipLength,
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const created = (await response.json()) as LiveSession;
      setUrl("");
      router.push(`/live/${encodeURIComponent(created.id)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("startError"));
    } finally {
      setLoading(false);
    }
  }

  async function stopCapture() {
    if (!selected) return;
    setError(null);
    setStopping(true);
    try {
      const response = await fetch(`/api/live/sessions/${encodeURIComponent(selected.id)}/stop`, {
        method: "POST",
      });
      if (!response.ok) throw new Error(await responseError(response));
      const updated = (await response.json()) as LiveSession;
      setSelected(updated);
      await refreshSessions();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("stopError"));
    } finally {
      setStopping(false);
    }
  }

  const selectedIsActive = Boolean(selected && ACTIVE_STATES.has(selected.status));
  const hasActiveSession = sessions.some((item) => ACTIVE_STATES.has(item.status));
  const totalClips = (selected?.segments ?? []).reduce(
    (count, segment) => count + (segment.task?.clips?.length ?? 0),
    0,
  );
  const processedIntervals = (selected?.segments ?? []).filter((item) =>
    ["completed", "error"].includes(item.status),
  ).length;

  return (
    <AppShell>
      <main className="mx-auto w-full max-w-6xl space-y-8 px-4 py-8 md:px-8 md:py-12">
        <section className="relative overflow-hidden rounded-3xl border bg-card p-6 shadow-sm md:p-9">
          <div className="pointer-events-none absolute -right-20 -top-24 size-72 rounded-full bg-brand/10 blur-3xl" />
          <div className="relative space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full border bg-background/80 px-3 py-1 text-xs font-medium text-muted-foreground">
              <Radio className="size-3.5 text-brand" />
              {t("eyebrow")}
            </div>
            <div className="space-y-2">
              <h1 className="font-display text-3xl font-bold tracking-tight md:text-5xl">{t("title")}</h1>
              <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground md:text-base">{t("description")}</p>
            </div>

            {!isPending && session?.user ? (
              <form className="space-y-4" onSubmit={startCapture}>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <Input
                    data-tour="live-source-form"
                    aria-label={t("urlLabel")}
                    autoComplete="url"
                    inputMode="url"
                    placeholder={t("urlPlaceholder")}
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    disabled={loading || hasActiveSession}
                    className="h-12 flex-1 bg-background"
                  />
                  <Button type="submit" className="h-12 gap-2 px-5" disabled={loading || hasActiveSession}>
                    {loading ? <LoaderCircle className="size-4 animate-spin" /> : <Radio className="size-4" />}
                    {loading ? t("starting") : t("start")}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
                  <span>{t("make")}</span>
                  <select
                    aria-label={t("clipsPerIntervalLabel")}
                    className="h-9 rounded-lg border bg-background px-3 text-foreground"
                    value={clipsPerInterval}
                    onChange={(event) => setClipsPerInterval(Number(event.target.value))}
                    disabled={loading || hasActiveSession}
                  >
                    {[1, 2, 3, 5].map((count) => <option key={count} value={count}>{t("clipsCount", { count })}</option>)}
                  </select>
                  <span>{t("every")}</span>
                  <select
                    aria-label={t("intervalLabel")}
                    className="h-9 rounded-lg border bg-background px-3 text-foreground"
                    value={intervalSeconds}
                    onChange={(event) => setIntervalSeconds(Number(event.target.value))}
                    disabled={loading || hasActiveSession}
                  >
                    {[300, 600, 900, 1800].map((seconds) => <option key={seconds} value={seconds}>{t("minutes", { count: seconds / 60 })}</option>)}
                  </select>
                  <span>{t("clipLengthLabel")}</span>
                  <select
                    aria-label={t("clipLengthLabel")}
                    className="h-9 rounded-lg border bg-background px-3 text-foreground"
                    value={clipLength}
                    onChange={(event) => setClipLength(event.target.value)}
                    disabled={loading || hasActiveSession}
                  >
                    {(["auto", "short", "medium", "long"] as const).map((length) => (
                      <option key={length} value={length}>{t(`clipLengths.${length}`)}</option>
                    ))}
                  </select>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{t("billingNotice")}</p>
              </form>
            ) : !isPending ? (
              <Button asChild><Link href="/sign-in">{t("signIn")}</Link></Button>
            ) : null}

            {error && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>
        </section>

        {sessionId && selected && (
          <section className="space-y-5 rounded-2xl border bg-card p-5 md:p-7" aria-live="polite">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <Button asChild size="sm" variant="ghost" className="-ml-2 mb-1">
                  <Link href="/live"><ArrowLeft className="mr-1.5 size-4" />{t("backToLives")}</Link>
                </Button>
                <div className="flex items-center gap-2">
                  <span className={`size-2.5 rounded-full ${selected.status === "recording" ? "animate-pulse bg-emerald-500" : "bg-muted-foreground"}`} />
                  <h2 className="font-semibold">{t(`statuses.${selected.status}`)}</h2>
                </div>
                <p className="max-w-2xl truncate text-sm text-muted-foreground">
                  {selected.source_title || selected.source_url}
                </p>
              </div>
              {selectedIsActive && (
                <Button variant="outline" className="gap-2" onClick={stopCapture} disabled={stopping}>
                  {stopping ? <LoaderCircle className="size-4 animate-spin" /> : <Square className="size-3.5 fill-current" />}
                  {stopping ? t("stopping") : t("stop")}
                </Button>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border bg-background p-4">
                <div className="text-2xl font-bold tabular-nums">{formatDuration(selected.captured_seconds)}</div>
                <div className="text-xs text-muted-foreground">{t("recordedTime")}</div>
              </div>
              <div className="rounded-xl border bg-background p-4">
                <div className="text-2xl font-bold tabular-nums">{selected.segments?.length ?? 0}</div>
                <div className="text-xs text-muted-foreground">{t("intervalsCaptured")}</div>
              </div>
              <div className="rounded-xl border bg-background p-4">
                <div className="text-2xl font-bold tabular-nums">{processedIntervals}</div>
                <div className="text-xs text-muted-foreground">{t("intervalsProcessed")}</div>
              </div>
              <div className="rounded-xl border bg-background p-4">
                <div className="text-2xl font-bold tabular-nums">{totalClips}</div>
                <div className="text-xs text-muted-foreground">{t("clipsGenerated")}</div>
              </div>
            </div>

            {selected.error_message && (
              <Alert variant="destructive"><AlertDescription>{selected.error_message}</AlertDescription></Alert>
            )}
            <div className="flex items-center justify-between gap-3 text-sm">
              <h3 className="font-semibold">{t("clipsTitle")}</h3>
              <span className="text-muted-foreground">{t("cadence", {
                clips: selected.clips_per_interval,
                minutes: selected.interval_seconds / 60,
              })}</span>
            </div>
            {clips.length ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {clips.map((clip) => (
                  <article key={clip.id} className="overflow-hidden rounded-xl border bg-background">
                    <video
                      className="aspect-[9/16] max-h-[360px] w-full bg-black object-contain"
                      controls
                      preload="metadata"
                      src={clip.video_url?.startsWith("/tasks/")
                        ? `/api${clip.video_url}`
                        : `/api/tasks/${clip.taskId}/clips/${clip.id}/file`}
                    />
                    <div className="space-y-2 p-3">
                      <p className="line-clamp-2 text-sm font-medium">{clip.hook_title || clip.text || t("untitledClip")}</p>
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>{t("segmentNumber", { number: clip.segmentIndex + 1 })}</span>
                        <span>{clip.virality_score ?? 0}% {t("virality")}</span>
                      </div>
                      <div className="flex gap-2">
                        <Button asChild variant="outline" size="sm" className="flex-1">
                          <Link href={`/api/tasks/${clip.taskId}/clips/${clip.id}/file?download=true`}>
                            <ArrowDownToLine className="mr-1.5 size-3.5" />{t("export")}
                          </Link>
                        </Button>
                        <Button asChild size="sm" className="flex-1">
                          <Link href={`/tasks/${clip.taskId}`}>{t("review")}</Link>
                        </Button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
                {selected.status === "recording" ? t("waitingForFirstInterval") : t("noClipsYet")}
              </div>
            )}
          </section>
        )}

        {!sessionId && (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t("historyTitle")}</h2>
            <LiveSessionsTable sessions={sessions} />
          </section>
        )}

        {sessionId && (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t("historyTitle")}</h2>
            <LiveSessionsTable sessions={sessions} />
          </section>
        )}

        <div className="flex items-start gap-3 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-brand" />
          <p>{t("supportNotice")}</p>
        </div>
        <FeatureTourHost enabled={Boolean(session?.user?.id)} busy={loading || stopping} onlyTours={LIVE_TOURS} />
      </main>
    </AppShell>
  );
}

function LiveSessionsTable({ sessions }: { sessions: LiveSession[] }) {
  const t = useTranslations("live");
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" }),
    [],
  );

  if (!sessions.length) {
    return <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">{t("emptyHistory")}</div>;
  }

  return (
    <div className="overflow-x-auto rounded-2xl border bg-card">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-3 font-medium">{t("liveColumn")}</th>
            <th className="px-4 py-3 font-medium">{t("statusColumn")}</th>
            <th className="px-4 py-3 font-medium">{t("clipsColumn")}</th>
            <th className="px-4 py-3 font-medium">{t("dateColumn")}</th>
            <th className="px-4 py-3"><span className="sr-only">{t("view")}</span></th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {sessions.map((item) => (
            <tr key={item.id} className="hover:bg-muted/30">
              <td className="max-w-[360px] truncate px-4 py-3 font-medium" title={item.source_title || item.source_url}>
                {item.source_title || item.source_url}
              </td>
              <td className="px-4 py-3">
                <span className="inline-flex items-center gap-2 rounded-full bg-muted px-2.5 py-1 text-xs">
                  <span className={`size-2 rounded-full ${item.status === "recording" ? "animate-pulse bg-emerald-500" : "bg-muted-foreground"}`} />
                  {t(`statuses.${item.status}`)}
                </span>
              </td>
              <td className="px-4 py-3 tabular-nums">{item.clip_count ?? 0}</td>
              <td className="px-4 py-3 text-muted-foreground">{dateFormatter.format(new Date(item.created_at))}</td>
              <td className="px-4 py-3 text-right">
                <Button asChild size="sm" variant="outline">
                  <Link href={`/live/${encodeURIComponent(item.id)}`}>{t("view")}</Link>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
