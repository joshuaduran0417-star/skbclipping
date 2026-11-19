"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle, ArrowDownToLine, ArrowLeft, Captions, Check, ChevronDown, Crop, Info, Link2, LoaderCircle, Radio, SlidersHorizontal, Sparkles, Square, Timer } from "lucide-react";
import { AppShell } from "@/components/app/app-shell";
import { ClipStylePreview, type ClipStyleTemplate } from "@/components/clip-style-preview";
import { ComposerSettings } from "@/components/composer-settings";
import { FramingGlyph, FramingPreview } from "@/components/framing-preview";
import { LIVE_OUTPUT_FORMATS, type HookTitleStyle, type OutputFormat } from "@/lib/create-settings";
import { FeatureTourHost } from "@/components/feature-tour";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { livePlayerUrl } from "@/lib/live-player";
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
  progress_message?: string | null;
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
  game_title?: string | null;
  subtitle_language?: LiveSubtitleLanguage;
  source_video_id?: string | null;
  status: "queued" | "recording" | "stopping" | "completed" | "error" | "cancelled";
  interval_seconds: number;
  clips_per_interval: number;
  clip_length: string;
  output_format?: OutputFormat;
  captured_seconds: number;
  started_at?: string | null;
  ended_at?: string | null;
  clip_count?: number;
  error_message?: string | null;
  created_at: string;
  segments?: LiveSegment[];
};

type CaptionTemplate = {
  id: string;
  name: string;
  description?: string;
} & ClipStyleTemplate;

const LIVE_TOURS = ["live-streaming"] as const;
const ACTIVE_STATES = new Set(["queued", "recording", "stopping"]);
const LIVE_SUBTITLE_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
  { code: "pt", name: "Português" },
  { code: "fr", name: "Français" },
  { code: "de", name: "Deutsch" },
  { code: "it", name: "Italiano" },
  { code: "ar", name: "العربية" },
  { code: "ja", name: "日本語" },
  { code: "ko", name: "한국어" },
  { code: "zh", name: "中文" },
  { code: "hi", name: "हिन्दी" },
  { code: "id", name: "Bahasa Indonesia" },
  { code: "ru", name: "Русский" },
  { code: "tr", name: "Türkçe" },
] as const;
type LiveSubtitleLanguage = "auto" | (typeof LIVE_SUBTITLE_LANGUAGES)[number]["code"];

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
  const tHome = useTranslations("home");
  const templatesLoadError = t("templatesLoadError");
  const locale = useLocale();
  const { data: session, isPending } = useSession();
  const router = useRouter();
  const params = useParams<{ sessionId?: string }>();
  const sessionId = sessionIdProp ?? params?.sessionId;
  const [url, setUrl] = useState("");
  const [intervalSeconds, setIntervalSeconds] = useState(300);
  const [clipsPerInterval, setClipsPerInterval] = useState(2);
  const [clipLength, setClipLength] = useState("auto");
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("vertical");
  const [captionTemplate, setCaptionTemplate] = useState("default");
  const [subtitleLanguage, setSubtitleLanguage] = useState<LiveSubtitleLanguage>("auto");
  const [hookStyle, setHookStyle] = useState<HookTitleStyle>("clean");
  const [availableTemplates, setAvailableTemplates] = useState<CaptionTemplate[]>([
    { id: "default", name: "Default" },
  ]);
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [selected, setSelected] = useState<LiveSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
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
    let active = true;
    fetch("/api/caption-templates")
      .then(async (response) => {
        if (!response.ok) throw new Error(templatesLoadError);
        const data = (await response.json()) as { templates?: CaptionTemplate[] };
        if (!Array.isArray(data.templates) || !data.templates.some((item) => item.id === "default")) {
          throw new Error(templatesLoadError);
        }
        if (active) setAvailableTemplates(data.templates);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : templatesLoadError);
      });
    return () => {
      active = false;
    };
  }, [templatesLoadError]);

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
          output_format: outputFormat,
          caption_template: captionTemplate,
          subtitle_language: subtitleLanguage,
          hook_style: hookStyle,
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
  const selectedIsRecording = selected?.status === "recording";
  const selectedIsStopping = selected?.status === "stopping";
  useEffect(() => {
    if (!selectedIsRecording) return;
    setClockNow(Date.now());
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [selectedIsRecording]);

  const hasActiveSession = sessions.some((item) => ACTIVE_STATES.has(item.status));
  const selectedTemplateName =
    availableTemplates.find((template) => template.id === captionTemplate)?.name
    ?? availableTemplates[0]?.name
    ?? "Default";
  const selectedFramingName = tHome(`framingOptions.${outputFormat}.label`);
  const selectedSubtitleLanguage = subtitleLanguage === "auto"
    ? t("subtitleLanguages.auto")
    : LIVE_SUBTITLE_LANGUAGES.find((language) => language.code === subtitleLanguage)?.name ?? subtitleLanguage;
  const styleSummary = `${t(`clipLengthChoices.${clipLength}`)} · ${tHome("framing")}: ${selectedFramingName} · ${t("captionStyleShort")}: ${selectedTemplateName} · ${t("subtitleLanguageShort")}: ${selectedSubtitleLanguage} · ${t("hookStyleShort")}: ${t(`hookStyles.${hookStyle}`)}`;
  const recordedSeconds = useMemo(() => {
    if (!selected) return 0;
    const startedAt = Date.parse(selected.started_at ?? "");
    const endedAt = Date.parse(selected.ended_at ?? "");
    if (selected.status === "recording" && Number.isFinite(startedAt)) {
      const end = Number.isFinite(endedAt) ? endedAt : clockNow;
      return Math.max(selected.captured_seconds, Math.floor((end - startedAt) / 1000));
    }
    if (selected.status === "stopping" && Number.isFinite(startedAt) && Number.isFinite(endedAt)) {
      return Math.max(selected.captured_seconds, Math.floor((endedAt - startedAt) / 1000));
    }
    return selected.captured_seconds;
  }, [clockNow, selected]);
  const recordingStart = selected?.started_at
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" })
      .format(new Date(selected.started_at))
    : null;
  const totalClips = (selected?.segments ?? []).reduce(
    (count, segment) => count + (segment.task?.clips?.length ?? 0),
    0,
  );
  const processedIntervals = (selected?.segments ?? []).filter((item) =>
    ["completed", "error"].includes(item.status),
  ).length;
  const failedSegments = (selected?.segments ?? []).filter((item) => item.status === "error");
  const playerUrl = selected
    ? livePlayerUrl(
      selected.source_type,
      selected.source_url,
      typeof window === "undefined" ? "" : window.location.hostname,
      selected.source_video_id,
    )
    : null;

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
              <form className="space-y-3" onSubmit={startCapture}>
                <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                  <div className="min-w-0 flex-1 rounded-2xl border bg-background shadow-[0_1px_2px_rgb(0_0_0/0.04),0_12px_40px_-12px_rgb(0_0_0/0.12)] transition-all focus-within:border-foreground/25 focus-within:shadow-[0_1px_2px_rgb(0_0_0/0.04),0_16px_48px_-12px_rgb(0_0_0/0.18)]">
                    <div className="flex items-start gap-3 p-3 pb-2 sm:p-4 sm:pb-2">
                    <span className="mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden>
                      <Link2 className="size-5" />
                    </span>
                    <Input
                      data-tour="live-source-form"
                      aria-label={t("urlLabel")}
                      autoComplete="url"
                      inputMode="url"
                      placeholder={t("urlPlaceholder")}
                      value={url}
                      onChange={(event) => setUrl(event.target.value)}
                      disabled={loading || hasActiveSession}
                      className="h-11 min-w-0 flex-1 border-0 bg-transparent px-0 text-base shadow-none outline-none placeholder:text-muted-foreground/80 focus-visible:ring-0 md:text-base"
                    />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 px-3 pb-3 sm:px-4">
                    <div className="flex w-full min-w-0 items-center gap-2">
                      <ComposerSettings
                        label={t("settingsMenuLabel")}
                        sections={[
                      {
                        id: "length",
                        label: t("clipLengthLabel"),
                        icon: <Timer />,
                        value: t(`clipLengthChoices.${clipLength}`),
                        content: (
                          <>
                            <p className="mb-2 text-sm font-medium">{t("clipLengthLabel")}</p>
                            <div role="radiogroup" aria-label={t("clipLengthLabel")} className="grid gap-1">
                              {(["auto", "short", "medium", "long"] as const).map((length) => (
                                <button
                                  key={length}
                                  type="button"
                                  role="radio"
                                  aria-checked={clipLength === length}
                                  disabled={loading || hasActiveSession}
                                  onClick={() => setClipLength(length)}
                                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-accent disabled:opacity-50 ${clipLength === length ? "bg-accent" : ""}`}
                                >
                                  <span>{t(`clipLengthChoices.${length}`)}</span>
                                  {clipLength === length && <Check className="size-4" />}
                                </button>
                              ))}
                            </div>
                            <p className="mt-2 text-xs text-muted-foreground">{t("clipLengthHint")}</p>
                          </>
                        ),
                      },
                      {
                        id: "cadence",
                        label: t("intervalLabel"),
                        icon: <Radio />,
                        value: `${t("clipsCount", { count: clipsPerInterval })} · ${t("minutes", { count: intervalSeconds / 60 })}`,
                        content: (
                          <div className="space-y-5">
                            <section>
                              <p className="mb-2 text-sm font-medium">{t("clipsPerIntervalLabel")}</p>
                              <div role="radiogroup" aria-label={t("clipsPerIntervalLabel")} className="grid gap-1">
                                {([1, 2, 3, 5] as const).map((count) => (
                                  <button
                                    key={count}
                                    type="button"
                                    role="radio"
                                    aria-checked={clipsPerInterval === count}
                                    disabled={loading || hasActiveSession}
                                    onClick={() => setClipsPerInterval(count)}
                                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-accent disabled:opacity-50 ${clipsPerInterval === count ? "bg-accent" : ""}`}
                                  >
                                    <span>{t("clipsCount", { count })}</span>
                                    {clipsPerInterval === count && <Check className="size-4" />}
                                  </button>
                                ))}
                              </div>
                            </section>
                            <section className="border-t pt-4">
                              <p className="mb-2 text-sm font-medium">{t("intervalLabel")}</p>
                              <div role="radiogroup" aria-label={t("intervalLabel")} className="grid gap-1">
                                {([300, 600, 900, 1800] as const).map((seconds) => (
                                  <button
                                    key={seconds}
                                    type="button"
                                    role="radio"
                                    aria-checked={intervalSeconds === seconds}
                                    disabled={loading || hasActiveSession}
                                    onClick={() => setIntervalSeconds(seconds)}
                                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-accent disabled:opacity-50 ${intervalSeconds === seconds ? "bg-accent" : ""}`}
                                  >
                                    <span>{t("minutes", { count: seconds / 60 })}</span>
                                    {intervalSeconds === seconds && <Check className="size-4" />}
                                  </button>
                                ))}
                              </div>
                            </section>
                          </div>
                        ),
                      },
                      {
                        id: "framing",
                        label: tHome("framing"),
                        icon: <Crop />,
                        value: selectedFramingName,
                        content: (
                          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_180px]">
                            <div className="min-w-0">
                              <p className="mb-2 text-sm font-medium">{tHome("framing")}</p>
                              <div role="radiogroup" aria-label={tHome("framing")} className="grid grid-cols-2 gap-2">
                                {LIVE_OUTPUT_FORMATS.map((format) => (
                                  <button
                                    key={format}
                                    type="button"
                                    role="radio"
                                    aria-checked={outputFormat === format}
                                    disabled={loading || hasActiveSession}
                                    onClick={() => setOutputFormat(format)}
                                    className={`rounded-xl border p-3 text-left transition-colors hover:bg-accent disabled:opacity-50 ${outputFormat === format ? "border-foreground ring-1 ring-foreground" : ""}`}
                                  >
                                    <FramingGlyph kind={format} />
                                    <span className="mt-2 block text-sm font-medium">
                                      {tHome(`framingOptions.${format}.label`)}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">
                                      {tHome(`framingOptions.${format}.hint`)}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="flex flex-col items-center">
                              <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                                {tHome("livePreview")}
                              </p>
                              <FramingPreview kind={outputFormat} thumbnail={null} />
                            </div>
                          </div>
                        ),
                      },
                      {
                        id: "captions",
                        label: t("captionStyleLabel"),
                        icon: <Captions />,
                        value: `${selectedTemplateName} · ${selectedSubtitleLanguage}`,
                        content: (
                          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_180px]">
                            <div className="space-y-4">
                              <p className="mb-2 text-sm font-medium">{t("captionStyleLabel")}</p>
                              <div role="radiogroup" aria-label={t("captionStyleLabel")} className="grid gap-1">
                                {availableTemplates.map((template) => (
                                  <button
                                    key={template.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={captionTemplate === template.id}
                                    disabled={loading || hasActiveSession}
                                    onClick={() => setCaptionTemplate(template.id)}
                                    className={`flex w-full min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-accent disabled:opacity-50 ${captionTemplate === template.id ? "bg-accent" : ""}`}
                                  >
                                    <span
                                      className="size-3 shrink-0 rounded-full border"
                                      style={{ backgroundColor: template.font_color || "#FFFFFF" }}
                                    />
                                    <span className="min-w-0 flex-1">
                                      <span className="block font-medium">{template.name}</span>
                                      {template.description && (
                                        <span className="block truncate text-xs text-muted-foreground">{template.description}</span>
                                      )}
                                    </span>
                                    {captionTemplate === template.id && <Check className="size-4" />}
                                  </button>
                                ))}
                              </div>
                              <section className="border-t pt-4">
                                <label htmlFor="live-subtitle-language" className="mb-2 block text-sm font-medium">
                                  {t("subtitleLanguageLabel")}
                                </label>
                                <Select
                                  value={subtitleLanguage}
                                  onValueChange={(value) => {
                                    const language = LIVE_SUBTITLE_LANGUAGES.find((item) => item.code === value);
                                    if (value === "auto") setSubtitleLanguage("auto");
                                    else if (language) setSubtitleLanguage(language.code);
                                  }}
                                  disabled={loading || hasActiveSession}
                                >
                                  <SelectTrigger id="live-subtitle-language" aria-label={t("subtitleLanguageLabel")} className="w-full">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="auto">{t("subtitleLanguages.auto")}</SelectItem>
                                    {LIVE_SUBTITLE_LANGUAGES.map((language) => (
                                      <SelectItem key={language.code} value={language.code}>
                                        {language.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <p className="mt-2 text-xs text-muted-foreground">{t("subtitleLanguageHint")}</p>
                              </section>
                            </div>
                            <div className="flex flex-col items-center rounded-xl border bg-muted/40 p-3">
                              <ClipStylePreview template={availableTemplates.find((item) => item.id === captionTemplate)} hookStyle={hookStyle} />
                              <p className="mt-2 text-center text-[11px] text-muted-foreground">{tHome("livePreview")}</p>
                            </div>
                          </div>
                        ),
                      },
                      {
                        id: "hook",
                        label: t("hookStyleLabel"),
                        icon: <Sparkles />,
                        value: t(`hookStyles.${hookStyle}`),
                        content: (
                          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_180px]">
                            <div>
                              <p className="mb-2 text-sm font-medium">{t("hookStyleLabel")}</p>
                              <div role="radiogroup" aria-label={t("hookStyleLabel")} className="grid gap-1">
                                {(["clean", "highlight", "boxed", "outlined"] as const).map((style) => (
                                  <button
                                    key={style}
                                    type="button"
                                    role="radio"
                                    aria-checked={hookStyle === style}
                                    disabled={loading || hasActiveSession}
                                    onClick={() => setHookStyle(style)}
                                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-accent disabled:opacity-50 ${hookStyle === style ? "bg-accent" : ""}`}
                                  >
                                    <span>{t(`hookStyles.${style}`)}</span>
                                    {hookStyle === style && <Check className="size-4" />}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="flex flex-col items-center rounded-xl border bg-muted/40 p-3">
                              <ClipStylePreview template={availableTemplates.find((item) => item.id === captionTemplate)} hookStyle={hookStyle} />
                              <p className="mt-2 text-center text-[11px] text-muted-foreground">{tHome("livePreview")}</p>
                            </div>
                          </div>
                        ),
                      },
                        ]}
                        trigger={(
                          <button
                            type="button"
                            aria-label={t("settingsMenuLabel")}
                            title={styleSummary}
                            disabled={loading || hasActiveSession}
                            className="inline-flex h-9 min-w-0 max-w-[min(82vw,520px)] flex-1 items-center gap-2 rounded-full border px-3 text-xs font-medium text-foreground/80 transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50 sm:max-w-[min(62vw,520px)]"
                          >
                            <SlidersHorizontal className="size-4 shrink-0" />
                            <span className="truncate">{styleSummary}</span>
                            <ChevronDown className="size-3 shrink-0 opacity-60" />
                          </button>
                        )}
                      />
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            aria-label={t("supportNoticeTitle")}
                            title={t("supportNoticeTitle")}
                            className="ml-auto flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Info className="size-4" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="end" collisionPadding={12} className="w-[min(92vw,320px)] rounded-2xl text-xs leading-relaxed text-muted-foreground">
                          <p>{t("supportNotice")}</p>
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                </div>
                  <Button
                    type="submit"
                    aria-label={loading ? t("starting") : t("start")}
                    disabled={!url.trim() || loading || hasActiveSession}
                    className="h-12 w-full shrink-0 gap-2 rounded-full bg-red-600 px-5 text-white shadow-sm hover:bg-red-700 disabled:bg-red-600/50 disabled:text-white/80 lg:w-auto"
                  >
                    {loading ? <LoaderCircle className="size-4 animate-spin" /> : <Radio className="size-4" />}
                    {loading ? t("starting") : t("start")}
                  </Button>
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
                {recordingStart && (
                  <p className="text-sm text-muted-foreground">
                    {t("recordingStartedAt", { time: recordingStart })}
                  </p>
                )}
                {selectedIsStopping && (
                  <p data-testid="live-stopping-hint" className="text-sm text-muted-foreground">{t("stoppingHint")}</p>
                )}
                <p className="text-sm text-muted-foreground">
                  {tHome("framing")}: {tHome(`framingOptions.${selected.output_format ?? "vertical"}.label`)}
                </p>
                {selected.output_format === "gaming" && selected.game_title && (
                  <p className="text-sm text-muted-foreground">
                    {tHome("gamingDetectedGame", { name: selected.game_title })}
                  </p>
                )}
              </div>
              {selectedIsActive && (
                <Button variant="outline" className="gap-2" onClick={stopCapture} disabled={stopping || selectedIsStopping}>
                  {stopping || selectedIsStopping ? <LoaderCircle className="size-4 animate-spin" /> : <Square className="size-3.5 fill-current" />}
                  {stopping || selectedIsStopping ? t("stopping") : t("stop")}
                </Button>
              )}
            </div>

            <section aria-label={t("playerTitle")} className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-semibold">{t("playerTitle")}</h3>
                {selected.status === "recording" && (
                  <span className="inline-flex items-center gap-2 rounded-full bg-red-600 px-3 py-1 text-xs font-semibold text-white">
                    <span className="size-2 animate-pulse rounded-full bg-white" />
                    {t("liveBadge")}
                  </span>
                )}
              </div>
              <div className="relative aspect-video overflow-hidden rounded-xl border bg-black">
                {selectedIsActive && playerUrl ? (
                  <iframe
                    className="size-full"
                    src={playerUrl}
                    title={t("playerTitle")}
                    allow="autoplay; encrypted-media; picture-in-picture; web-share"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                  />
                ) : (
                  <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-white/80">
                    <Radio className="size-8 text-red-500" />
                    <p>{playerUrl ? t("playerEnded") : t("playerUnavailable")}</p>
                    <a
                      className="underline underline-offset-4"
                      href={selected.source_url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t("openSource")}
                    </a>
                  </div>
                )}
                {selectedIsActive && (
                  <div className="pointer-events-none absolute bottom-3 left-3 inline-flex items-center gap-2 rounded-lg bg-black/75 px-3 py-2 text-sm font-semibold text-white shadow">
                    <Timer className="size-4" />
                    <span data-testid="live-player-timer">{formatDuration(recordedSeconds)}</span>
                  </div>
                )}
              </div>
            </section>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border bg-background p-4">
                <div className="text-2xl font-bold tabular-nums">{formatDuration(recordedSeconds)}</div>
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
              <Alert variant="destructive" data-testid="live-session-error">
                <AlertCircle className="size-4" />
                <AlertTitle>{t("sessionErrorTitle")}</AlertTitle>
                <AlertDescription className="whitespace-pre-line break-words">{selected.error_message}</AlertDescription>
              </Alert>
            )}
            {failedSegments.length > 0 && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" />
                <AlertDescription className="space-y-2">
                  {failedSegments.map((segment) => (
                    <p key={segment.id}>
                      {t("segmentNumber", { number: segment.segment_index + 1 })}:{" "}
                      {segment.error_message || segment.task?.progress_message || t("statuses.error")}
                      {segment.task && (
                        <>
                          {" "}
                          <Link className="font-medium underline" href={`/tasks/${segment.task.id}`}>
                            {t("review")}
                          </Link>
                        </>
                      )}
                    </p>
                  ))}
                </AlertDescription>
              </Alert>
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
                      className={`${selected?.output_format === "original" ? "" : "aspect-[9/16]"} max-h-[360px] w-full bg-black object-contain`}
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
    <>
      <ul className="space-y-3 md:hidden" aria-label={t("historyTitle")}>
        {sessions.map((item) => (
          <li key={item.id} className="min-w-0 rounded-xl border bg-card p-4">
            <div className="flex min-w-0 items-start justify-between gap-3">
              <p
                className="line-clamp-2 min-w-0 break-words text-sm font-medium"
                title={item.source_title || item.source_url}
              >
                {item.source_title || item.source_url}
              </p>
              <span className="inline-flex shrink-0 items-center gap-2 rounded-full bg-muted px-2.5 py-1 text-xs">
                <span className={`size-2 rounded-full ${item.status === "recording" ? "animate-pulse bg-emerald-500" : "bg-muted-foreground"}`} />
                {t(`statuses.${item.status}`)}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-[1fr_auto] items-end gap-3 border-t pt-3">
              <dl className="grid min-w-0 grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-muted-foreground">{t("clipsColumn")}</dt>
                  <dd className="mt-1 tabular-nums">{item.clip_count ?? 0}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-muted-foreground">{t("dateColumn")}</dt>
                  <dd className="mt-1 truncate text-muted-foreground">
                    {dateFormatter.format(new Date(item.created_at))}
                  </dd>
                </div>
              </dl>
              <Button asChild size="sm" variant="outline">
                <Link href={`/live/${encodeURIComponent(item.id)}`}>{t("view")}</Link>
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
        <table className="w-full table-fixed text-left text-sm">
          <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-3 font-medium md:px-4">{t("liveColumn")}</th>
              <th className="px-3 py-3 font-medium md:px-4">{t("statusColumn")}</th>
              <th className="px-3 py-3 font-medium md:px-4">{t("clipsColumn")}</th>
              <th className="px-3 py-3 font-medium md:px-4">{t("dateColumn")}</th>
              <th className="px-3 py-3 md:px-4"><span className="sr-only">{t("view")}</span></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {sessions.map((item) => (
              <tr key={item.id} className="hover:bg-muted/30">
                <td className="max-w-[360px] truncate px-3 py-3 font-medium md:px-4" title={item.source_title || item.source_url}>
                  {item.source_title || item.source_url}
                </td>
                <td className="px-3 py-3 md:px-4">
                  <span className="inline-flex items-center gap-2 rounded-full bg-muted px-2.5 py-1 text-xs">
                    <span className={`size-2 rounded-full ${item.status === "recording" ? "animate-pulse bg-emerald-500" : "bg-muted-foreground"}`} />
                    {t(`statuses.${item.status}`)}
                  </span>
                </td>
                <td className="px-3 py-3 tabular-nums md:px-4">{item.clip_count ?? 0}</td>
                <td className="whitespace-nowrap px-3 py-3 text-muted-foreground md:px-4">
                  {dateFormatter.format(new Date(item.created_at))}
                </td>
                <td className="px-3 py-3 text-right md:px-4">
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/live/${encodeURIComponent(item.id)}`}>{t("view")}</Link>
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
