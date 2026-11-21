"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Clapperboard,
  Gamepad2,
  LoaderCircle,
  LockKeyhole,
  Pause,
  Play,
  ScanFace,
  Save,
  Sparkles,
  Upload,
} from "lucide-react";

import {
  computeLayout,
  parseGamingLayoutConfig,
  type GamingRect,
} from "@/lib/gaming/layout";
import { fetchGenerations, type GenerationSummary } from "@/lib/generations";

interface GamingProject {
  id: string;
  task_id: string | null;
  live_session_id: string | null;
  config: unknown;
  status?: string;
  detection?: unknown;
}

interface Region {
  camera?: GamingRect;
  gameplay?: GamingRect;
}

interface LayoutOptions {
  camera_share: 0.2 | 0.3 | 0.4;
  camera_zoom: number;
  gameplay_mode: "full" | "center";
  fill: "blur" | "black";
  hud_margin: number;
  captions_y: number;
  locked: boolean;
}

interface Point {
  x: number;
  y: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isGamingProject(value: unknown): value is GamingProject {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    (typeof value.task_id === "string" || value.task_id === null) &&
    (typeof value.live_session_id === "string" || value.live_session_id === null)
  );
}

function isGamingRect(value: unknown): value is GamingRect {
  if (!isRecord(value)) return false;
  const { x, y, width, height } = value;
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    typeof width === "number" &&
    typeof height === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    x >= 0 &&
    y >= 0 &&
    width > 0 &&
    height > 0 &&
    x + width <= 1 &&
    y + height <= 1
  );
}

function cameraSuggestion(project: GamingProject | null): GamingRect | null {
  if (!project || !isRecord(project.detection)) return null;
  const camera = project.detection.camera;
  return isRecord(camera) && isGamingRect(camera.rect) ? camera.rect : null;
}

function sameRect(a: GamingRect | undefined, b: GamingRect | null): boolean {
  return Boolean(
    a &&
      b &&
      Math.abs(a.x - b.x) < 0.0001 &&
      Math.abs(a.y - b.y) < 0.0001 &&
      Math.abs(a.width - b.width) < 0.0001 &&
      Math.abs(a.height - b.height) < 0.0001,
  );
}

async function apiError(response: Response, fallback: string): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (isRecord(body)) {
      if (typeof body.detail === "string") return body.detail;
      if (typeof body.error === "string") return body.error;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function rectFromPoints(start: Point, end: Point): GamingRect {
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  return {
    x,
    y,
    width: Math.abs(start.x - end.x),
    height: Math.abs(start.y - end.y),
  };
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${remainder.toString().padStart(2, "0")}`
    : `${minutes.toString().padStart(2, "0")}:${remainder.toString().padStart(2, "0")}`;
}

const DEFAULT_OPTIONS: LayoutOptions = {
  camera_share: 0.3,
  camera_zoom: 1,
  gameplay_mode: "full",
  fill: "blur",
  hud_margin: 0,
  captions_y: 0.8,
  locked: false,
};

export function GamingWorkspace() {
  const t = useTranslations("shell.gaming");
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const sourceFrameRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const dragStartRef = useRef<Point | null>(null);
  const [tasks, setTasks] = useState<GenerationSummary[]>([]);
  const [projects, setProjects] = useState<GamingProject[]>([]);
  const [sourceTaskId, setSourceTaskId] = useState("");
  const [project, setProject] = useState<GamingProject | null>(null);
  const [regions, setRegions] = useState<Region>({});
  const [options, setOptions] = useState<LayoutOptions>(DEFAULT_OPTIONS);
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeRegion, setActiveRegion] = useState<"camera" | "gameplay" | null>(null);
  const [draftRegion, setDraftRegion] = useState<GamingRect | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sourceTasks = useMemo(
    () => tasks.filter((task) => task.source_url?.startsWith("upload://")),
    [tasks],
  );
  const selectedTask = sourceTasks.find((task) => task.id === sourceTaskId) ?? null;
  const suggestedCamera = cameraSuggestion(project);

  const parsedConfig = useMemo(() => {
    if (!regions.camera || !regions.gameplay) return null;
    try {
      return parseGamingLayoutConfig({
        schema_version: 1,
        camera_rect: regions.camera,
        gameplay_rect: regions.gameplay,
        ...options,
      });
    } catch {
      return null;
    }
  }, [regions, options]);

  const composition = useMemo(() => {
    if (!parsedConfig || !sourceSize) return { layout: null, error: null };
    try {
      return {
        layout: computeLayout(sourceSize.width, sourceSize.height, parsedConfig),
        error: null,
      };
    } catch (reason) {
      return {
        layout: null,
        error: reason instanceof Error ? reason.message : t("layoutInvalid"),
      };
    }
  }, [parsedConfig, sourceSize, t]);

  const loadWorkspace = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [generationList, projectResponse] = await Promise.all([
        fetchGenerations(),
        fetch("/api/gaming/projects", { cache: "no-store" }),
      ]);
      if (!projectResponse.ok) {
        throw new Error(await apiError(projectResponse, t("loadFailed")));
      }
      const projectBody: unknown = await projectResponse.json();
      const projectList =
        isRecord(projectBody) && Array.isArray(projectBody.projects)
          ? projectBody.projects.filter(isGamingProject)
          : [];
      setTasks(generationList);
      setProjects(projectList);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("loadFailed"));
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (!project?.id || project.status !== "detecting") return;
    let active = true;
    const projectId = project.id;
    const poll = async () => {
      try {
        const response = await fetch(`/api/gaming/projects/${projectId}`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error(await apiError(response, t("loadFailed")));
        const updated: unknown = await response.json();
        if (!active || !isGamingProject(updated)) return;
        setProject((current) => (current?.id === projectId ? updated : current));
        setProjects((current) =>
          current.map((item) => (item.id === projectId ? updated : item)),
        );
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : t("loadFailed"));
      }
    };
    const interval = window.setInterval(() => void poll(), 1500);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [project?.id, project?.status, t]);

  const restoreProject = useCallback((nextProject: GamingProject) => {
    setProject(nextProject);
    setError(null);
    setActiveRegion(null);
    setDraftRegion(null);
    setIsDirty(false);
    setSourceSize(null);
    setDuration(0);
    setCurrentTime(0);
    setIsPlaying(false);
    if (isRecord(nextProject.config) && Object.keys(nextProject.config).length > 0) {
      try {
        const config = parseGamingLayoutConfig(nextProject.config);
        setRegions({ camera: config.camera_rect, gameplay: config.gameplay_rect });
        setOptions({
          camera_share: config.camera_share ?? 0.3,
          camera_zoom: config.camera_zoom ?? 1,
          gameplay_mode: config.gameplay_mode ?? "full",
          fill: config.fill ?? "blur",
          hud_margin: config.hud_margin ?? 0,
          captions_y: config.captions_y ?? 0.8,
          locked: config.locked ?? false,
        });
      } catch {
        setRegions({});
        setOptions(DEFAULT_OPTIONS);
        setError(t("invalidSavedLayout"));
      }
    } else {
      setRegions({});
      setOptions(DEFAULT_OPTIONS);
    }
  }, [t]);

  const selectSource = useCallback(
    async (taskId: string) => {
      setSourceTaskId(taskId);
      setProject(null);
      setRegions({});
      setOptions(DEFAULT_OPTIONS);
      setSourceSize(null);
      setDuration(0);
      setCurrentTime(0);
      setIsPlaying(false);
      setError(null);
      if (!taskId) return;

      const existing = projects.find((item) => item.task_id === taskId);
      if (existing) {
        restoreProject(existing);
        return;
      }

      setIsSaving(true);
      try {
        const response = await fetch("/api/gaming/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task_id: taskId }),
        });
        if (!response.ok) throw new Error(await apiError(response, t("projectFailed")));
        const created: unknown = await response.json();
        if (!isGamingProject(created)) throw new Error(t("projectFailed"));
        setProjects((current) => [created, ...current]);
        restoreProject(created);
      } catch (reason) {
        setSourceTaskId("");
        setError(reason instanceof Error ? reason.message : t("projectFailed"));
      } finally {
        setIsSaving(false);
      }
    },
    [projects, restoreProject, t],
  );

  const framePoint = useCallback((event: React.PointerEvent<HTMLDivElement>): Point | null => {
    const frame = sourceFrameRef.current;
    if (!frame) return null;
    const bounds = frame.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width),
      y: clamp((event.clientY - bounds.top) / bounds.height),
    };
  }, []);

  const beginSelection = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!activeRegion || !sourceSize || options.locked) return;
      const point = framePoint(event);
      if (!point) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      dragStartRef.current = point;
      setDraftRegion({ x: point.x, y: point.y, width: 0, height: 0 });
    },
    [activeRegion, framePoint, options.locked, sourceSize],
  );

  const updateSelection = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!dragStartRef.current) return;
      const point = framePoint(event);
      if (point) setDraftRegion(rectFromPoints(dragStartRef.current, point));
    },
    [framePoint],
  );

  const finishSelection = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const start = dragStartRef.current;
      const end = framePoint(event);
      dragStartRef.current = null;
      if (!start || !end || !activeRegion || options.locked) {
        setDraftRegion(null);
        return;
      }
      const rect = rectFromPoints(start, end);
      if (rect.width < 0.01 || rect.height < 0.01) {
        setDraftRegion(null);
        return;
      }
      setRegions((current) => ({ ...current, [activeRegion]: rect }));
      setIsDirty(true);
      setDraftRegion(null);
      setActiveRegion(null);
    },
    [activeRegion, framePoint, options.locked],
  );

  useEffect(() => {
    const video = videoRef.current;
    const canvas = previewCanvasRef.current;
    const layout = composition.layout;
    if (!video || !canvas || !layout) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    let animationFrame = 0;
    let videoFrameCallback = 0;
    let active = true;
    const drawFrame = () => {
      if (!active) return;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const camera = layout.camera;
        const gameplay = layout.gameplay;
        context.clearRect(0, 0, canvas.width, canvas.height);
        if (layout.fill === "blur") {
          const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
          const width = video.videoWidth * scale;
          const height = video.videoHeight * scale;
          context.filter = "blur(24px)";
          context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
          context.filter = "none";
        } else {
          context.fillStyle = "#000";
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(
          video,
          gameplay.crop.x,
          gameplay.crop.y,
          gameplay.crop.width,
          gameplay.crop.height,
          gameplay.image.x,
          gameplay.image.y,
          gameplay.image.width,
          gameplay.image.height,
        );
        context.drawImage(
          video,
          camera.crop.x,
          camera.crop.y,
          camera.crop.width,
          camera.crop.height,
          camera.image.x,
          camera.image.y,
          camera.image.width,
          camera.image.height,
        );
      }
    };
    const draw = () => {
      drawFrame();
      if (!active) return;
      if (!video.paused) {
        if ("requestVideoFrameCallback" in video) {
          videoFrameCallback = video.requestVideoFrameCallback(onVideoFrame);
        } else {
          animationFrame = requestAnimationFrame(onAnimationFrame);
        }
      }
    };
    const onVideoFrame = () => {
      videoFrameCallback = 0;
      draw();
    };
    const onAnimationFrame = () => {
      animationFrame = 0;
      draw();
    };
    const requestDraw = () => {
      if (video.paused && !animationFrame) {
        animationFrame = requestAnimationFrame(() => {
          animationFrame = 0;
          drawFrame();
        });
      } else if (!video.paused && !videoFrameCallback && !animationFrame) {
        draw();
      }
    };
    video.addEventListener("loadeddata", requestDraw);
    video.addEventListener("seeked", requestDraw);
    video.addEventListener("timeupdate", requestDraw);
    video.addEventListener("play", requestDraw);
    video.addEventListener("pause", requestDraw);
    draw();
    return () => {
      active = false;
      video.removeEventListener("loadeddata", requestDraw);
      video.removeEventListener("seeked", requestDraw);
      video.removeEventListener("timeupdate", requestDraw);
      video.removeEventListener("play", requestDraw);
      video.removeEventListener("pause", requestDraw);
      cancelAnimationFrame(animationFrame);
      if (videoFrameCallback && "cancelVideoFrameCallback" in video) {
        video.cancelVideoFrameCallback(videoFrameCallback);
      }
    };
  }, [composition.layout, project?.id]);

  function togglePlayback() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : t("sourceLoadFailed"));
      });
    } else {
      video.pause();
    }
  }

  function seekTo(value: number) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(value)) return;
    video.currentTime = Math.max(0, Math.min(duration, value));
    setCurrentTime(video.currentTime);
  }

  async function saveLayout() {
    if (!project || !parsedConfig || !composition.layout) return;
    setIsSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/gaming/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: parsedConfig }),
      });
      if (!response.ok) throw new Error(await apiError(response, t("saveFailed")));
      const updated: unknown = await response.json();
      if (!isGamingProject(updated)) throw new Error(t("saveFailed"));
      setProjects((current) => current.map((item) => (item.id === project.id ? updated : item)));
      setProject(updated);
      setIsDirty(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("saveFailed"));
    } finally {
      setIsSaving(false);
    }
  }

  async function detectRegions() {
    if (!project || project.status === "detecting" || isSaving || isGenerating) return;
    setError(null);
    try {
      const response = await fetch(`/api/gaming/projects/${project.id}/detect`, {
        method: "POST",
      });
      if (!response.ok) throw new Error(await apiError(response, t("detectionFailed")));
      const updated: unknown = await response.json();
      if (!isGamingProject(updated)) throw new Error(t("detectionFailed"));
      setProject(updated);
      setProjects((current) =>
        current.map((item) => (item.id === project.id ? updated : item)),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("detectionFailed"));
    }
  }

  function applyCameraSuggestion() {
    if (!suggestedCamera || options.locked) return;
    setRegions((current) => ({ ...current, camera: suggestedCamera }));
    setIsDirty(true);
    setActiveRegion(null);
  }

  async function generateClips() {
    if (
      !project ||
      isDirty ||
      !parsedConfig ||
      !composition.layout ||
      !selectedTask?.source_url
    ) return;
    setIsGenerating(true);
    setError(null);
    try {
      const response = await fetch("/api/tasks/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: { url: selectedTask.source_url, title: selectedTask.source_title },
          gaming_project_id: project.id,
          output_format: "vertical",
          processing_mode: "fast",
        }),
      });
      if (!response.ok) throw new Error(await apiError(response, t("exportFailed")));
      const result: unknown = await response.json();
      if (!isRecord(result) || typeof result.task_id !== "string") {
        throw new Error(t("exportFailed"));
      }
      router.push(`/tasks/${result.task_id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("exportFailed"));
      setIsGenerating(false);
    }
  }

  const sourceUrl = project ? `/api/gaming/projects/${project.id}/media` : null;

  return (
    <main className="flex min-h-[calc(100dvh-8rem)] flex-col bg-[#0b0b0d] text-zinc-100 md:min-h-dvh">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 bg-[#111113] px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500/20 to-orange-400/20 text-fuchsia-300 ring-1 ring-white/10">
            <Gamepad2 className="size-5" aria-hidden />
          </div>
          <div className="min-w-0">
            <h1 className="truncate font-display text-xl font-bold tracking-tight">{t("title")}</h1>
            <p className="text-xs text-zinc-400">{t("intro")}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <label className="sr-only" htmlFor="gaming-source">{t("source")}</label>
          {isLoading ? (
            <span className="text-sm text-zinc-400">{t("loading")}</span>
          ) : sourceTasks.length > 0 ? (
            <select
              id="gaming-source"
              className="h-10 w-[min(22rem,65vw)] rounded-lg border border-white/10 bg-[#1a1a1d] px-3 text-sm text-zinc-100 outline-none transition focus:border-fuchsia-400/70"
              value={sourceTaskId}
              onChange={(event) => void selectSource(event.target.value)}
              disabled={isSaving || isGenerating}
            >
              <option value="">{t("chooseSource")}</option>
              {sourceTasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.source_title || t("untitledSource")} · {new Date(task.created_at).toLocaleDateString()}
                </option>
              ))}
            </select>
          ) : (
            <Link
              href="/create"
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-white px-3 text-sm font-semibold text-zinc-900 transition hover:bg-zinc-200"
            >
              <Upload className="size-4" aria-hidden />
              {t("uploadInCreate")}
            </Link>
          )}
        </div>
      </header>

      {error && (
        <p className="mx-4 mt-3 rounded-lg border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-200 sm:mx-6" role="alert">
          {error}
        </p>
      )}

      {project && sourceUrl ? (
        <div className="grid min-h-0 flex-1 xl:grid-cols-[minmax(0,1fr)_320px]">
          <section className="flex min-w-0 flex-col">
            <div className="grid min-h-[420px] flex-1 content-center gap-5 p-4 sm:p-6 xl:grid-cols-[minmax(0,1fr)_230px]">
              <div className="min-w-0">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zinc-300">
                    <span className="size-2 rounded-full bg-cyan-400" />
                    {t("sourceFrame")}
                  </div>
                  {sourceSize && (
                    <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                      {sourceSize.width} × {sourceSize.height}
                    </span>
                  )}
                </div>
                <div
                  ref={sourceFrameRef}
                  className={`relative mx-auto overflow-hidden rounded-xl bg-black shadow-2xl ring-1 ring-white/10 ${
                    activeRegion ? "cursor-crosshair touch-none" : ""
                  }`}
                  style={{
                    aspectRatio: sourceSize ? `${sourceSize.width} / ${sourceSize.height}` : "16 / 9",
                    width: sourceSize
                      ? `min(100%, ${(sourceSize.width / sourceSize.height) * 55}vh)`
                      : "100%",
                    maxHeight: "55vh",
                  }}
                  onPointerDown={beginSelection}
                  onPointerMove={updateSelection}
                  onPointerUp={finishSelection}
                  onPointerCancel={finishSelection}
                >
                  <video
                    ref={videoRef}
                    src={sourceUrl}
                    playsInline
                    preload="metadata"
                    className="absolute inset-0 size-full object-contain"
                    onLoadedMetadata={(event) => {
                      setSourceSize({
                        width: event.currentTarget.videoWidth,
                        height: event.currentTarget.videoHeight,
                      });
                      setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0);
                    }}
                    onDurationChange={(event) =>
                      setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)
                    }
                    onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                    onError={() => setError(t("sourceLoadFailed"))}
                  />
                  <div
                    className="absolute inset-0"
                    style={{ pointerEvents: activeRegion ? "auto" : "none" }}
                    aria-label={t("regionSelector")}
                  >
                    {regions.camera && (
                      <div
                        className="absolute border-2 border-cyan-300"
                        style={{
                          left: `${regions.camera.x * 100}%`,
                          top: `${regions.camera.y * 100}%`,
                          width: `${regions.camera.width * 100}%`,
                          height: `${regions.camera.height * 100}%`,
                        }}
                      >
                        <span className="absolute -top-6 left-0 bg-cyan-300 px-1.5 py-0.5 text-[10px] font-semibold text-black">
                          {t("camera")}
                        </span>
                      </div>
                    )}
                    {suggestedCamera && !sameRect(regions.camera, suggestedCamera) && (
                      <div
                        className="absolute border-2 border-dashed border-fuchsia-300"
                        style={{
                          left: `${suggestedCamera.x * 100}%`,
                          top: `${suggestedCamera.y * 100}%`,
                          width: `${suggestedCamera.width * 100}%`,
                          height: `${suggestedCamera.height * 100}%`,
                        }}
                      >
                        <span className="absolute -top-6 left-0 bg-fuchsia-300 px-1.5 py-0.5 text-[10px] font-semibold text-black">
                          {t("cameraSuggestionLabel")}
                        </span>
                      </div>
                    )}
                    {regions.gameplay && (
                      <div
                        className="absolute border-2 border-amber-300"
                        style={{
                          left: `${regions.gameplay.x * 100}%`,
                          top: `${regions.gameplay.y * 100}%`,
                          width: `${regions.gameplay.width * 100}%`,
                          height: `${regions.gameplay.height * 100}%`,
                        }}
                      >
                        <span className="absolute -top-6 left-0 bg-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-black">
                          {t("gameplay")}
                        </span>
                      </div>
                    )}
                    {draftRegion && (
                      <div
                        className="absolute border-2 border-white bg-white/10"
                        style={{
                          left: `${draftRegion.x * 100}%`,
                          top: `${draftRegion.y * 100}%`,
                          width: `${draftRegion.width * 100}%`,
                          height: `${draftRegion.height * 100}%`,
                        }}
                      />
                    )}
                  </div>
                  {activeRegion && (
                    <div className="absolute left-3 top-3 rounded-md bg-black/75 px-2 py-1 text-xs font-medium text-white">
                      {activeRegion === "camera" ? t("selectCamera") : t("selectGameplay")}
                    </div>
                  )}
                </div>
                <p className="mt-2 text-center text-xs text-zinc-500">{t("drawHint")}</p>
              </div>

              <div className="flex min-w-0 flex-col">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-zinc-300">
                  <span className="flex items-center gap-2">
                    <span className="size-2 rounded-full bg-fuchsia-400" />
                    {t("preview")}
                  </span>
                  <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">9:16</span>
                </div>
                <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl bg-[#050506] p-3 ring-1 ring-white/10">
                  {composition.layout ? (
                    <canvas
                      ref={previewCanvasRef}
                      width={1080}
                      height={1920}
                      aria-label={t("preview")}
                      className="mx-auto block h-auto max-h-[55vh] w-full max-w-[270px] rounded-lg bg-black object-contain"
                    />
                  ) : (
                    <div className="flex aspect-[9/16] max-h-[55vh] w-full max-w-[270px] items-center justify-center rounded-lg border border-dashed border-white/15 p-5 text-center text-xs text-zinc-500">
                      {sourceSize ? t("chooseBothRegions") : t("playSourceToPreview")}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="border-t border-white/10 bg-[#101012] px-4 py-4 sm:px-6">
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={togglePlayback}
                  disabled={!sourceSize}
                  aria-label={isPlaying ? t("pause") : t("play")}
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white text-zinc-900 transition hover:bg-zinc-200 disabled:opacity-40"
                >
                  {isPlaying ? <Pause className="size-4" fill="currentColor" /> : <Play className="ml-0.5 size-4" fill="currentColor" />}
                </button>
                <span className="min-w-[7rem] font-mono text-xs tabular-nums text-zinc-300">
                  {formatTime(currentTime)} <span className="text-zinc-600">/</span> {formatTime(duration)}
                </span>
                <label className="sr-only" htmlFor="gaming-timeline">{t("timeline")}</label>
                <input
                  id="gaming-timeline"
                  type="range"
                  min={0}
                  max={Math.max(duration, 0.01)}
                  step={0.05}
                  value={Math.min(currentTime, duration)}
                  onChange={(event) => seekTo(Number(event.target.value))}
                  disabled={!duration}
                  className="gaming-range min-w-32 flex-1 accent-fuchsia-400 disabled:opacity-40"
                />
                <span className="hidden text-xs text-zinc-500 sm:inline">{t("timeline")}</span>
              </div>
              <div className="relative h-12 overflow-hidden rounded-lg border border-white/10 bg-[#17171a]">
                <div className="absolute inset-x-0 top-0 flex h-5 items-center justify-between px-3 font-mono text-[9px] text-zinc-500">
                  <span>{formatTime(0)}</span>
                  <span>{formatTime(duration * 0.25)}</span>
                  <span>{formatTime(duration * 0.5)}</span>
                  <span>{formatTime(duration * 0.75)}</span>
                  <span>{formatTime(duration)}</span>
                </div>
                <div className="absolute inset-x-2 bottom-2 top-6 overflow-hidden rounded border border-cyan-400/40 bg-cyan-500/15">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-500/30 to-blue-500/20 transition-[width]"
                    style={{ width: duration ? `${Math.min(100, (currentTime / duration) * 100)}%` : "0%" }}
                  />
                </div>
                <div
                  aria-hidden
                  className="pointer-events-none absolute bottom-0 top-0 z-10 w-px bg-white shadow-[0_0_8px_rgba(255,255,255,0.7)]"
                  style={{ left: duration ? `${Math.min(100, (currentTime / duration) * 100)}%` : "0%" }}
                />
              </div>
            </div>
          </section>

          <aside className="border-t border-white/10 bg-[#111113] p-4 sm:p-5 xl:border-l xl:border-t-0">
            <div className="mb-5 flex items-center gap-2">
              <Sparkles className="size-4 text-fuchsia-300" aria-hidden />
              <h2 className="text-sm font-semibold">{t("aiFeatures")}</h2>
            </div>
            <section className="rounded-xl bg-gradient-to-br from-fuchsia-600/25 via-violet-500/15 to-orange-400/15 p-3 ring-1 ring-fuchsia-300/20">
              <p className="text-xs font-medium text-zinc-200">{t("autoDetection")}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">{t("detectionDescription")}</p>
              <button
                type="button"
                onClick={() => void detectRegions()}
                disabled={project.status === "detecting" || isSaving || isGenerating}
                className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-amber-400 via-fuchsia-500 to-violet-500 px-3 text-xs font-semibold text-white shadow-lg shadow-fuchsia-950/30 transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
              >
                {project.status === "detecting" ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                ) : (
                  <ScanFace className="size-4" aria-hidden />
                )}
                {project.status === "detecting" ? t("detecting") : t("detectRegions")}
              </button>
              {suggestedCamera && project.status !== "detecting" && (
                <button
                  type="button"
                  onClick={applyCameraSuggestion}
                  disabled={options.locked || isSaving || isGenerating}
                  className="mt-2 flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-fuchsia-200/20 bg-black/20 px-3 text-xs font-medium text-zinc-100 transition hover:bg-black/35 disabled:opacity-50"
                >
                  <Check className="size-3.5" aria-hidden />
                  {t("applyCameraSuggestion")}
                </button>
              )}
              {project.status === "detecting" && (
                <p className="mt-2 text-[11px] text-fuchsia-100/80" role="status">{t("detecting")}</p>
              )}
              {suggestedCamera && project.status !== "detecting" && (
                <p className="mt-2 text-[11px] text-emerald-200" role="status">{t("cameraSuggestionReady")}</p>
              )}
              {project.status === "needs_manual" && (
                <p className="mt-2 text-[11px] text-amber-100/80">{t("noCameraSuggestion")}</p>
              )}
              {project.status === "error" && (
                <p className="mt-2 text-[11px] text-red-200" role="alert">{t("detectionFailed")}</p>
              )}
            </section>

            <section className="mt-5 border-t border-white/10 pt-5">
              <div className="mb-3 flex items-center gap-2">
                <Clapperboard className="size-4 text-zinc-400" aria-hidden />
                <h2 className="text-sm font-semibold">{t("cameraAndGameplay")}</h2>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setActiveRegion("camera")}
                  disabled={!sourceSize || isSaving || isGenerating || options.locked}
                  className={`min-h-[72px] rounded-lg border p-2 text-xs transition disabled:opacity-40 ${
                    activeRegion === "camera"
                      ? "border-cyan-300 bg-cyan-400/15 text-cyan-100"
                      : "border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]"
                  }`}
                >
                  <ScanFace className="mx-auto mb-2 size-4 text-cyan-300" aria-hidden />
                  {t("selectCamera")}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveRegion("gameplay")}
                  disabled={!sourceSize || isSaving || isGenerating || options.locked}
                  className={`min-h-[72px] rounded-lg border p-2 text-xs transition disabled:opacity-40 ${
                    activeRegion === "gameplay"
                      ? "border-amber-300 bg-amber-400/15 text-amber-100"
                      : "border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]"
                  }`}
                >
                  <Gamepad2 className="mx-auto mb-2 size-4 text-amber-300" aria-hidden />
                  {t("selectGameplay")}
                </button>
              </div>
              {activeRegion && (
                <button
                  type="button"
                  className="mt-2 h-8 w-full rounded-md text-xs text-zinc-400 transition hover:bg-white/5 hover:text-white"
                  onClick={() => setActiveRegion(null)}
                >
                  {t("cancelSelection")}
                </button>
              )}
              <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={options.locked}
                  onChange={(event) => {
                    setOptions((current) => ({ ...current, locked: event.target.checked }));
                    setIsDirty(true);
                    setActiveRegion(null);
                    setDraftRegion(null);
                  }}
                  className="size-4 accent-fuchsia-400"
                />
                <LockKeyhole className="size-3.5 text-zinc-400" aria-hidden />
                {t("lockRegions")}
              </label>
            </section>

            <section className="mt-5 border-t border-white/10 pt-5">
              <h2 className="mb-3 text-sm font-semibold">{t("distribution")}</h2>
              <div className="space-y-4">
                <label className="block text-xs text-zinc-400">
                  {t("cameraShare")}
                  <select
                    className="mt-1.5 block h-9 w-full rounded-lg border border-white/10 bg-[#1a1a1d] px-2.5 text-xs text-zinc-100 outline-none focus:border-fuchsia-400/70"
                    value={options.camera_share}
                    onChange={(event) => {
                      setOptions((current) => ({ ...current, camera_share: Number(event.target.value) as LayoutOptions["camera_share"] }));
                      setIsDirty(true);
                    }}
                  >
                    <option value={0.2}>{t("share20")}</option>
                    <option value={0.3}>{t("share30")}</option>
                    <option value={0.4}>{t("share40")}</option>
                  </select>
                </label>
                <label className="block text-xs text-zinc-400">
                  <span className="flex justify-between">
                    <span>{t("cameraZoom")}</span>
                    <span className="font-mono text-zinc-300">{options.camera_zoom.toFixed(2)}×</span>
                  </span>
                  <input
                    type="range"
                    aria-label={t("cameraZoom")}
                    min={1}
                    max={1.5}
                    step={0.05}
                    value={options.camera_zoom}
                    onChange={(event) => {
                      setOptions((current) => ({ ...current, camera_zoom: Number(event.target.value) }));
                      setIsDirty(true);
                    }}
                    className="gaming-range mt-2 block w-full accent-fuchsia-400"
                  />
                </label>
                <label className="block text-xs text-zinc-400">
                  {t("backgroundFill")}
                  <select
                    className="mt-1.5 block h-9 w-full rounded-lg border border-white/10 bg-[#1a1a1d] px-2.5 text-xs text-zinc-100 outline-none focus:border-fuchsia-400/70"
                    value={options.fill}
                    onChange={(event) => {
                      setOptions((current) => ({ ...current, fill: event.target.value as LayoutOptions["fill"] }));
                      setIsDirty(true);
                    }}
                  >
                    <option value="blur">{t("blur")}</option>
                    <option value="black">{t("black")}</option>
                  </select>
                </label>
                <label className="block text-xs text-zinc-400">
                  {t("gameplayFraming")}
                  <select
                    className="mt-1.5 block h-9 w-full rounded-lg border border-white/10 bg-[#1a1a1d] px-2.5 text-xs text-zinc-100 outline-none focus:border-fuchsia-400/70"
                    value={options.gameplay_mode}
                    onChange={(event) => {
                      setOptions((current) => ({
                        ...current,
                        gameplay_mode: event.target.value as LayoutOptions["gameplay_mode"],
                      }));
                      setIsDirty(true);
                    }}
                  >
                    <option value="full">{t("fullGameplay")}</option>
                    <option value="center">{t("centerGameplay")}</option>
                  </select>
                </label>
                <label className="block text-xs text-zinc-400">
                  <span className="flex justify-between">
                    <span>{t("hudProtection")}</span>
                    <span className="font-mono text-zinc-300">{Math.round(options.hud_margin * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    aria-label={t("hudProtection")}
                    min={0}
                    max={0.15}
                    step={0.01}
                    value={options.hud_margin}
                    onChange={(event) => {
                      setOptions((current) => ({
                        ...current,
                        hud_margin: Number(event.target.value),
                      }));
                      setIsDirty(true);
                    }}
                    className="gaming-range mt-2 block w-full accent-fuchsia-400"
                  />
                </label>
              </div>
            </section>

            {(composition.error || composition.layout?.overlap) && (
              <p className={`mt-4 rounded-lg p-2.5 text-[11px] ${
                composition.error
                  ? "bg-red-500/10 text-red-200"
                  : "bg-amber-400/10 text-amber-100"
              }`} role={composition.error ? "alert" : "status"}>
                {composition.error ? t("layoutInvalid") : t("overlapWarning")}
              </p>
            )}

            <div className="mt-5 space-y-2 border-t border-white/10 pt-5">
              <button
                type="button"
                onClick={() => void saveLayout()}
                disabled={!composition.layout || !isDirty || isSaving || isGenerating}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] text-xs font-semibold text-zinc-100 transition hover:bg-white/[0.08] disabled:opacity-40"
              >
                {isSaving ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
                {isSaving ? t("saving") : t("saveLayout")}
              </button>
              <button
                type="button"
                onClick={() => void generateClips()}
                disabled={!composition.layout || isDirty || isSaving || isGenerating}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-fuchsia-600 to-violet-600 text-xs font-bold text-white shadow-lg shadow-fuchsia-950/30 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isGenerating ? <LoaderCircle className="size-4 animate-spin" /> : <Play className="size-4" fill="currentColor" />}
                {isGenerating ? t("startingExport") : t("exportMp4")}
              </button>
              {isDirty && <p className="text-center text-[10px] text-zinc-500">{t("saveBeforeExport")}</p>}
              <p className="pt-1 text-center text-[10px] leading-relaxed text-zinc-500">{t("exportNote")}</p>
            </div>
          </aside>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center p-6">
          <section className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#131315] p-8 text-center shadow-2xl">
            <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-fuchsia-500/20 to-orange-400/20 text-fuchsia-300 ring-1 ring-white/10">
              <Gamepad2 className="size-7" aria-hidden />
            </div>
            <h2 className="mt-5 font-display text-xl font-bold">{t("title")}</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">{t("intro")}</p>
            {isLoading ? (
              <p className="mt-5 text-sm text-zinc-500">{t("loading")}</p>
            ) : sourceTasks.length > 0 ? (
            <p className="mt-5 text-sm text-zinc-400">{t("chooseSource")}</p>
            ) : (
              <>
                <p className="mt-5 text-sm text-zinc-400">{t("noSources")}</p>
                <Link
                  href="/create"
                  className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg bg-white px-4 text-sm font-semibold text-zinc-900 transition hover:bg-zinc-200"
                >
                  <Upload className="size-4" aria-hidden />
                  {t("uploadInCreate")}
                </Link>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
