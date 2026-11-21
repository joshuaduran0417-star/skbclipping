"use client";
import { useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import {
  AlignCenter,
  Bookmark,
  Captions,
  Clapperboard,
  Crop,
  Droplet,
  Highlighter,
  Info,
  LoaderCircle,
  Palette,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  Volume2,
} from "lucide-react";
import { toast } from "sonner";
import { ApiRequestError, parseApiError } from "@/lib/api-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  DEFAULT_EFFECTS,
  captionAt,
  captionKey,
  captionTransform,
  clamp,
  replaceWords,
  setCaptionVisualSize,
  textTransform,
  uid,
  type EditDocument,
  type CaptionStyle,
  type CaptionTransform,
  type EditorState,
  type HookTitleStyle,
} from "@/lib/editor/document";
import { cn } from "@/lib/utils";
import { editorMessage, Field, Panel, Range, Section } from "./studio-ui";
import { BRollPanel } from "./broll-panel";
export type InspectorTab =
  | "captions"
  | "framing"
  | "watermark"
  | "broll"
  | "audio"
  | "effects";

const TABS = [
  ["captions", Captions],
  ["framing", Crop],
  ["watermark", Droplet],
  ["broll", Clapperboard],
  ["audio", Volume2],
  ["effects", Palette],
] as const;

function ColorField({
  label,
  inputLabel,
  value,
  onChange,
}: {
  label: string;
  inputLabel: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <div className="flex h-9 items-center gap-2 rounded-md border bg-transparent pl-1.5 pr-2 shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
        <input
          aria-label={inputLabel}
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="size-6 shrink-0 cursor-pointer rounded border-0 ring-1 ring-border bg-transparent p-0 outline-none [&::-moz-color-swatch]:rounded [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:rounded [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
        />
        <span className="font-mono text-xs uppercase text-muted-foreground">
          {value}
        </span>
      </div>
    </Field>
  );
}

function SwitchRow({
  id,
  label,
  checked,
  onChange,
  disabled = false,
}: {
  id: string;
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id} className="text-sm font-normal">
        {label}
      </Label>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}

interface Props {
  doc: EditDocument;
  asset: EditorState;
  tab: InspectorTab;
  setTab: (tab: InspectorTab) => void;
  time: number;
  editTime: number;
  seek: (value: number) => void;
  update: (change: (doc: EditDocument) => EditDocument, group?: string) => void;
  applyAll: (style: CaptionStyle) => Promise<void>;
  endpoint: string;
  watermarkAvailable: boolean;
  onWatermarkChange: (available: boolean) => void;
  brollId: string | null;
  selectBroll: (id: string | null) => void;
}
export function Inspector({
  doc,
  asset,
  tab,
  setTab,
  time,
  editTime,
  seek,
  update,
  applyAll,
  endpoint,
  watermarkAvailable,
  onWatermarkChange,
  brollId,
  selectBroll,
}: Props) {
  const t = useTranslations("editor");
  const activeCaption = captionAt(doc, editTime);
  const captionId = activeCaption ? captionKey(doc, activeCaption) : undefined;
  const placement: CaptionTransform = activeCaption ? captionTransform(doc, activeCaption) : textTransform(doc, "captions");
  const captionSize = (placement.size ?? doc.captions.size) * placement.scale;
  const scriptWords = useRef(doc.words);
  const [script, setScript] = useState<string | null>(null),
    [applying, setApplying] = useState(false),
    [watermarkBusy, setWatermarkBusy] = useState(false);
  const watermarkInput = useRef<HTMLInputElement>(null);
  const caption = (change: Partial<CaptionStyle>, group = "caption-style") =>
    update((d) => ({ ...d, captions: { ...d.captions, ...change } }), group);
  const hookWords = (doc.hookTitle ?? "").trim().split(/\s+/).filter(Boolean);
  const hookStyle: HookTitleStyle = {
    look: doc.hookStyle?.look ?? "clean",
    textColor: doc.hookStyle?.textColor ?? doc.captions.color,
    highlightColor: doc.hookStyle?.highlightColor ?? doc.captions.accent,
    highlightedWord: doc.hookStyle?.highlightedWord ?? null,
  };
  const updateHookStyle = (change: Partial<HookTitleStyle>) =>
    update((d) => ({
      ...d,
      hookStyle: {
        look: d.hookStyle?.look ?? "clean",
        textColor: d.hookStyle?.textColor ?? d.captions.color,
        highlightColor: d.hookStyle?.highlightColor ?? d.captions.accent,
        highlightedWord: d.hookStyle?.highlightedWord ?? null,
        ...change,
      },
    }), "hook-style");
  const setFramingPreset = (preset: EditDocument["framing"]["preset"]) =>
    update((d) => ({
      ...d,
      framing: {
        ...d.framing,
        preset,
        aspect: preset === "original" ? "original" : "vertical",
        fit:
          preset === "full_image"
            ? "contain"
            : preset === "auto9" && asset.hasLayout
              ? "auto"
              : "cover",
        zoom: 1,
        x: 0.5,
        y: 0.5,
      },
    }));
  const uploadWatermark = async (file?: File) => {
    if (!file) return;
    if (file.type !== "image/png" || file.size > 3 * 1024 * 1024) {
      toast.error(t("watermark.invalidFile"));
      return;
    }
    setWatermarkBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(`${endpoint}/watermark`, {
        method: "POST",
        body: form,
      });
      if (!response.ok)
        throw new ApiRequestError(
          await parseApiError(response, t("watermark.uploadFailed")),
        );
      onWatermarkChange(true);
      update(
        (d) => ({
          ...d,
          watermark: { ...d.watermark, enabled: true },
        }),
        "watermark",
      );
      toast.success(t("watermark.uploaded"));
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("watermark.uploadFailed"),
      );
    } finally {
      setWatermarkBusy(false);
    }
  };
  const removeWatermark = async () => {
    setWatermarkBusy(true);
    try {
      const response = await fetch(`${endpoint}/watermark`, {
        method: "DELETE",
      });
      if (!response.ok)
        throw new ApiRequestError(
          await parseApiError(response, t("watermark.removeFailed")),
        );
      onWatermarkChange(false);
      update(
        (d) => ({
          ...d,
          watermark: { ...d.watermark, enabled: false },
        }),
        "watermark",
      );
      toast.success(t("watermark.removed"));
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("watermark.removeFailed"),
      );
    } finally {
      setWatermarkBusy(false);
    }
  };
  return (
    <Panel
      aria-label={t("inspector.tools")}
      className="flex flex-col lg:h-full lg:min-h-0"
    >
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as InspectorTab)}
        className="gap-0 lg:min-h-0 lg:flex-1"
      >
        <div className="p-2">
          <TabsList className="grid w-full grid-cols-6 rounded-xl bg-stone-100 p-1 group-data-[orientation=horizontal]/tabs:h-auto dark:bg-stone-900">
            {TABS.map(([id, Icon]) => (
              <TabsTrigger
                key={id}
                value={id}
                data-tour={
                  id === "framing"
                    ? "editor-framing-tab"
                    : id === "watermark"
                      ? "editor-watermark-tab"
                      : undefined
                }
                className="h-auto flex-col gap-1 rounded-lg py-1.5 text-[11px] text-muted-foreground data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_2px_rgb(0_0_0/0.08)]"
              >
                <Icon />
                {t(`tabs.${id}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          <TabsContent value="captions" className="space-y-6 p-4">
            <Section
              title={t("captions.styleTitle")}
              description={t("captions.styleDescription")}
              action={
                <Switch
                  aria-label={t("captions.show")}
                  checked={doc.captions.enabled}
                  onCheckedChange={(enabled) => caption({ enabled })}
                />
              }
            >
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ["clean", false, "#FFFFFF"],
                    ["highlight", true, "#FACC15"],
                    ["pop", true, "#A3E635"],
                  ] as const
                ).map(([name, background, accent]) => {
                  const active =
                    doc.captions.background === background &&
                    doc.captions.accent.toUpperCase() === accent;
                  return (
                    <button
                      key={name}
                      aria-pressed={active}
                      className={cn(
                        "rounded-lg border p-1.5 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        active && "border-primary ring-1 ring-primary",
                      )}
                      onClick={() => caption({ background, accent })}
                    >
                      <span className="flex h-10 items-center justify-center rounded-md bg-stone-900 text-xs font-bold text-white">
                        <span
                          className={cn(
                            "px-1",
                            background && "rounded-sm bg-black/60",
                          )}
                        >
                          {t("captions.sampleLead")}{" "}
                          <span style={{ color: accent }}>{t("captions.sampleAccent")}</span>
                        </span>
                      </span>
                      <span className="block px-0.5 pt-1.5 text-xs font-medium">
                        {t(`captions.styles.${name}`)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <Field label={t("captions.font")}>
                <Select
                  value={doc.captions.font}
                  onValueChange={(font) =>
                    caption({ font: font as CaptionStyle["font"] })
                  }
                >
                  <SelectTrigger aria-label={t("captions.fontAria")} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="TikTokSans-Regular">TikTok Sans</SelectItem>
                    <SelectItem value="TikTokSans-Bold">TikTok Sans Bold</SelectItem>
                    <SelectItem value="Poppins-ExtraBold">
                      Poppins Extra Bold
                    </SelectItem>
                    <SelectItem value="THEBOLDFONT">The Bold Font</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Range
                label={t("captions.size")}
                value={Math.round(captionSize)}
                min={Math.min(20, Math.round(captionSize))}
                max={Math.max(132, Math.round(captionSize))}
                onChange={(size) => update(current => setCaptionVisualSize(current, size, captionId), `caption-size:${captionId ?? "all"}`)}
              />
              <Range
                label={t("captions.position")}
                value={(doc.captions.y + placement.y) * 100}
                min={0}
                max={100}
                unit="%"
                onChange={(y) => update(current => {
                  const transform = { ...(captionId ? current.captionTransforms?.[captionId] : undefined) ?? textTransform(current, "captions"), y: y / 100 - current.captions.y };
                  return captionId ? { ...current, captionTransforms: { ...current.captionTransforms, [captionId]: transform } } : { ...current, textTransforms: { ...current.textTransforms, captions: transform } };
                }, `caption-position:${captionId ?? "all"}`)}
              />
              <div className="grid grid-cols-2 gap-3">
                <ColorField
                  label={t("captions.text")}
                  inputLabel={t("captions.textColor")}
                  value={doc.captions.color}
                  onChange={(color) => caption({ color })}
                />
                <ColorField
                  label={t("captions.highlight")}
                  inputLabel={t("captions.highlightColor")}
                  value={doc.captions.accent}
                  onChange={(accent) => caption({ accent })}
                />
              </div>
              <SwitchRow
                id="caption-background"
                label={t("captions.background")}
                checked={doc.captions.background}
                onChange={(background) => caption({ background })}
              />
              <SwitchRow
                id="caption-karaoke"
                label={t("captions.karaoke")}
                checked={!!doc.captions.karaoke}
                onChange={(karaoke) => caption({ karaoke })}
              />
              <SwitchRow
                id="caption-uppercase"
                label={t("captions.uppercase")}
                checked={!!doc.captions.uppercase}
                onChange={(uppercase) => caption({ uppercase })}
              />
              <div className="flex items-center justify-between gap-3">
                <Label className="text-sm font-normal">{t("captions.wordsPerCaption")}</Label>
                <Select
                  value={String(doc.captions.wordsPerLine)}
                  onValueChange={(n) => caption({ wordsPerLine: Number(n) })}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label={t("captions.wordsPerCaption")}
                    className="w-16 tabular-nums"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    try {
                      localStorage.setItem(
                        "supoclip-caption-style",
                        JSON.stringify(doc.captions),
                      );
                      toast.success(t("captions.saved"));
                    } catch {
                      toast.error(t("captions.saveFailed"));
                    }
                  }}
                >
                  <Bookmark />
                  {t("captions.saveStyle")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    try {
                      const style = JSON.parse(
                        localStorage.getItem("supoclip-caption-style") ||
                          "null",
                      );
                      if (style?.font && style?.size) caption(style);
                      else toast.info(t("captions.saveFirst"));
                    } catch {
                      toast.error(t("captions.loadFailed"));
                    }
                  }}
                >
                  {t("captions.loadStyle")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="col-span-2"
                  disabled={applying}
                  onClick={async () => {
                    setApplying(true);
                    try {
                      await applyAll(doc.captions);
                    } finally {
                      setApplying(false);
                    }
                  }}
                >
                  {applying ? t("captions.applying") : t("captions.applyAll")}
                </Button>
              </div>
            </Section>
            <Section
              title={t("captions.hookTitle")}
              description={t("captions.hookDescription")}
            >
              <Input
                aria-label={t("captions.hookTitle")}
                maxLength={200}
                placeholder={t("captions.hookPlaceholder")}
                value={doc.hookTitle ?? ""}
                onChange={(e) => {
                  const hookTitle = e.target.value;
                  update((d) => ({ ...d, hookTitle }), "hook-title");
                }}
              />
              {hookWords.length > 0 && (
                <div className="space-y-4">
                  <Field label={t("captions.hookLooks")}>
                    <div className="grid grid-cols-2 gap-2">
                      {(["clean", "highlight", "boxed", "outlined"] as const).map((look) => (
                        <button
                          key={look}
                          type="button"
                          aria-pressed={hookStyle.look === look}
                          className={cn(
                            "rounded-lg border p-2 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
                            hookStyle.look === look && "border-primary ring-1 ring-primary",
                          )}
                          onClick={() => updateHookStyle({ look })}
                        >
                          <span className={cn(
                            "flex h-9 items-center justify-center rounded-md bg-stone-900 px-2 text-xs font-bold text-white",
                            look === "boxed" && "ring-2 ring-stone-700",
                            look === "outlined" && "[-webkit-text-stroke:0.6px]",
                          )}>
                            {hookWords.slice(0, 3).map((word, index) => (
                              <span
                                key={`${word}-${index}`}
                                style={{
                                  color: hookStyle.highlightedWord === index
                                    ? hookStyle.highlightColor
                                    : hookStyle.textColor,
                                  WebkitTextStrokeColor: look === "outlined" ? hookStyle.highlightColor : undefined,
                                }}
                                className={cn(
                                  hookStyle.highlightedWord === index && look === "highlight" && "rounded-sm bg-black px-0.5",
                                )}
                              >
                                {index > 0 ? " " : ""}{word}
                              </span>
                            ))}
                          </span>
                          <span className="block pt-1.5 text-xs font-medium">
                            {t(`captions.hookLooksOptions.${look}`)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <ColorField
                      label={t("captions.hookTextColor")}
                      inputLabel={t("captions.hookTextColor")}
                      value={hookStyle.textColor}
                      onChange={(textColor) => updateHookStyle({ textColor })}
                    />
                    <ColorField
                      label={t("captions.hookHighlightColor")}
                      inputLabel={t("captions.hookHighlightColor")}
                      value={hookStyle.highlightColor}
                      onChange={(highlightColor) => updateHookStyle({ highlightColor })}
                    />
                  </div>
                  <Field label={t("captions.hookHighlightWord")}>
                    <Select
                      value={hookStyle.highlightedWord !== null && hookStyle.highlightedWord >= 0 && hookStyle.highlightedWord < hookWords.length
                        ? String(hookStyle.highlightedWord)
                        : "none"}
                      onValueChange={(value) => updateHookStyle({
                        highlightedWord: value === "none" ? null : Number(value),
                      })}
                    >
                      <SelectTrigger aria-label={t("captions.hookHighlightWord")} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">{t("captions.noHookHighlight")}</SelectItem>
                        {hookWords.map((word, index) => (
                          <SelectItem key={`${index}-${word}`} value={String(index)}>
                            {index + 1}. {word}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              )}
            </Section>
            <Section
              title={
                <>
                  {t("captions.transcript")}{" "}
                  <span className="font-normal text-muted-foreground">
                    · {t("captions.wordCount", { count: doc.words.length })}
                  </span>
                </>
              }
              description={t("captions.transcriptDescription")}
              action={
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    scriptWords.current = doc.words;
                    setScript(
                      script === null
                        ? doc.words.map((w) => w.text).join(" ")
                        : null,
                    );
                  }}
                >
                  {script === null ? t("captions.editScript") : t("captions.closeScript")}
                </Button>
              }
            >
              {script !== null && (
                <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
                  <Textarea
                    className="min-h-24 bg-background text-sm"
                    aria-label={t("captions.scriptAria")}
                    value={script}
                    onChange={(e) => {
                      const text = e.target.value;
                      setScript(text);
                      try {
                        update(
                          (d) => ({
                            ...d,
                            words: replaceWords(
                              scriptWords.current,
                              text,
                              asset.duration,
                            ),
                          }),
                          "script",
                        );
                      } catch (error) {
                        toast.error(editorMessage(t, (error as Error).message));
                      }
                    }}
                  />
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs text-muted-foreground">
                      {t("captions.scriptHint")}
                    </p>
                    <Button
                      size="sm"
                      onClick={() => {
                        try {
                          update((d) => ({
                            ...d,
                            words: replaceWords(
                              scriptWords.current,
                              script,
                              asset.duration,
                            ),
                          }));
                          setScript(null);
                        } catch (e) {
                          toast.error(editorMessage(t, (e as Error).message));
                        }
                      }}
                    >
                      {t("captions.applyScript")}
                    </Button>
                  </div>
                </div>
              )}
              <ol className="max-h-72 space-y-1 overflow-y-auto rounded-lg border p-1">
                {doc.words.map((word, i) => {
                  const current = time >= word.start && time < word.end;
                  return (
                    <li
                      key={word.id}
                      className={cn(
                        "group grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-1 rounded-md py-1 pr-1 transition-colors hover:bg-accent/60",
                        current && "bg-accent",
                      )}
                    >
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("captions.seekWord", { n: i + 1 })}
                        title={t("captions.seekWordTitle")}
                        onClick={() => seek(word.start)}
                        className="size-7 text-muted-foreground"
                      >
                        <Play className="size-3" />
                      </Button>
                      <input
                        className="h-7 min-w-0 rounded-sm bg-transparent px-1.5 text-sm outline-none focus:bg-background focus:ring-2 focus:ring-ring/50"
                        aria-label={t("captions.word", { n: i + 1 })}
                        maxLength={120}
                        value={word.text}
                        onChange={(e) =>
                          update(
                            (d) => ({
                              ...d,
                              words: d.words.map((w) =>
                                w.id === word.id
                                  ? { ...w, text: e.target.value }
                                  : w,
                              ),
                            }),
                            `word-${word.id}`,
                          )
                        }
                      />
                      <span className="flex items-center">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("captions.highlightWord", { n: i + 1 })}
                          aria-pressed={word.highlight}
                          className={cn(
                            "size-7",
                            word.highlight
                              ? "bg-yellow-100 text-yellow-800 hover:bg-yellow-200"
                              : "text-muted-foreground",
                          )}
                          onClick={() =>
                            update((d) => ({
                              ...d,
                              words: d.words.map((w) =>
                                w.id === word.id
                                  ? { ...w, highlight: !w.highlight }
                                  : w,
                              ),
                            }))
                          }
                        >
                          <Highlighter className="size-3.5" />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("captions.deleteWord", { n: i + 1 })}
                          className="size-7 text-muted-foreground hover:text-destructive"
                          onClick={() =>
                            update((d) => ({
                              ...d,
                              words: d.words.filter((w) => w.id !== word.id),
                            }))
                          }
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </span>
                      <div className="col-start-2 col-span-2 flex items-center gap-1.5 px-1.5 text-[11px] text-muted-foreground tabular-nums">
                        <input
                          aria-label={t("captions.wordStart", { n: i + 1 })}
                          className="w-14 [appearance:textfield] rounded-sm bg-transparent px-1 outline-none hover:bg-background focus:bg-background focus:ring-2 focus:ring-ring/50 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          type="number"
                          min={0}
                          max={word.end - 0.01}
                          step="0.01"
                          value={Number(word.start.toFixed(2))}
                          onChange={(e) =>
                            update(
                              (d) => ({
                                ...d,
                                words: d.words.map((w) =>
                                  w.id === word.id
                                    ? {
                                        ...w,
                                        start: clamp(
                                          Number(e.target.value),
                                          0,
                                          w.end - 0.01,
                                        ),
                                      }
                                    : w,
                                ),
                              }),
                              `timing-${word.id}`,
                            )
                          }
                        />
                        <span aria-hidden>→</span>
                        <input
                          aria-label={t("captions.wordEnd", { n: i + 1 })}
                          className="w-14 [appearance:textfield] rounded-sm bg-transparent px-1 outline-none hover:bg-background focus:bg-background focus:ring-2 focus:ring-ring/50 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          type="number"
                          min={word.start + 0.01}
                          max={asset.duration}
                          step="0.01"
                          value={Number(word.end.toFixed(2))}
                          onChange={(e) =>
                            update(
                              (d) => ({
                                ...d,
                                words: d.words.map((w) =>
                                  w.id === word.id
                                    ? {
                                        ...w,
                                        end: clamp(
                                          Number(e.target.value),
                                          w.start + 0.01,
                                          asset.duration,
                                        ),
                                      }
                                    : w,
                                ),
                              }),
                              `timing-${word.id}`,
                            )
                          }
                        />
                      </div>
                    </li>
                  );
                })}
              </ol>
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() =>
                  update((d) => ({
                    ...d,
                    words: [
                      ...d.words,
                      {
                        id: uid(),
                        text: t("captions.newWord"),
                        start: Math.min(time, asset.duration - 0.1),
                        end: Math.min(asset.duration, time + 0.5),
                        highlight: false,
                      },
                    ].sort((a, b) => a.start - b.start),
                  }))
                }
              >
                <Plus />
                {t("captions.addWord")}
              </Button>
            </Section>
          </TabsContent>
          <TabsContent value="framing" className="space-y-6 p-4">
            <Section
              title={t("framing.title")}
              description={t("framing.description")}
            >
              <Field label={t("framing.preset")}>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  aria-label={t("framing.preset")}
                  className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3"
                  value={doc.framing.preset}
                  onValueChange={(preset) =>
                    preset &&
                    setFramingPreset(
                      preset as EditDocument["framing"]["preset"],
                    )
                  }
                >
                  {(
                    [
                      ["auto9", "auto9"],
                      ["full_image", "fullImage"],
                      ["speaker_pan", "speakerPan"],
                      ["split_screen", "splitScreen"],
                      ["original", "original"],
                    ] as const
                  ).map(([value, key]) => (
                    <ToggleGroupItem
                      key={value}
                      value={value}
                      disabled={
                        (value === "speaker_pan" && !asset.hasSpeakerPan) ||
                        (value === "split_screen" && !asset.hasSplitScreen)
                      }
                      className="h-auto min-h-10 justify-center whitespace-normal px-2 py-2 text-xs"
                    >
                      {t(`framing.presets.${key}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </Field>
              {(!asset.hasSpeakerPan || !asset.hasSplitScreen) && (
                <p className="text-xs text-muted-foreground">
                  {t("framing.detectedOptions")}
                </p>
              )}
              {asset.landscapeRecommended && doc.framing.aspect !== "original" && <Alert><Info /><AlertDescription>
                {t("framing.landscapeHint")}
                <Button variant="outline" size="sm" className="mt-2 w-full" onClick={() => update(current => ({ ...current, framing: { ...current.framing, aspect: "original", fit: "contain", zoom: 1, x: .5, y: .5 } }))}>{t("framing.useLandscape")}</Button>
              </AlertDescription></Alert>}
              <Field label={t("framing.aspect")}>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  aria-label={t("framing.aspect")}
                  className="w-full"
                  value={doc.framing.aspect}
                  onValueChange={(aspect) =>
                    aspect &&
                    update((d) => ({
                      ...d,
                      framing: {
                        ...d.framing,
                        preset: "custom",
                        aspect: aspect as EditDocument["framing"]["aspect"],
                      },
                    }))
                  }
                >
                  {(
                    [
                      ["vertical", "9:16"],
                      ["square", "1:1"],
                      ["original", t("framing.sourceRatio")],
                    ] as const
                  ).map(([value, ratio]) => (
                    <ToggleGroupItem
                      key={value}
                      value={value}
                      aria-label={t(`framing.aspects.${value}`)}
                      className="h-auto flex-1 flex-col gap-0.5 py-2"
                    >
                      <span className="text-sm font-semibold">{ratio}</span>
                      <span className="text-[11px] font-normal text-muted-foreground">
                        {t(`framing.aspects.${value}`)}
                      </span>
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </Field>
              <Field label={t("framing.fit")}>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  aria-label={t("framing.fit")}
                  className="w-full"
                  value={doc.framing.fit}
                  onValueChange={(fit) =>
                    fit &&
                    update((d) => ({
                      ...d,
                      framing: {
                        ...d.framing,
                        preset: "custom",
                        fit: fit as EditDocument["framing"]["fit"],
                      },
                    }))
                  }
                >
                  {asset.hasLayout && <ToggleGroupItem value="auto" className="flex-1 text-xs">{t("framing.autoLayout")}</ToggleGroupItem>}
                  <ToggleGroupItem value="cover" className="flex-1 text-xs">
                    {t("framing.fill")}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="contain" className="flex-1 text-xs">
                    {t("framing.contain")}
                  </ToggleGroupItem>
                </ToggleGroup>
              </Field>
            </Section>
            <Section title={t("framing.position")}>
              <Range
                label={t("framing.zoom")}
                min={1}
                max={3}
                step={0.01}
                value={doc.framing.zoom}
                unit="×"
                onChange={(zoom) =>
                  update(
                    (d) => ({ ...d, framing: { ...d.framing, zoom } }),
                    "zoom",
                  )
                }
              />
              <Range
                label={t("framing.horizontal")}
                min={0}
                max={100}
                value={doc.framing.x * 100}
                unit="%"
                onChange={(x) =>
                  update(
                    (d) => ({ ...d, framing: { ...d.framing, x: x / 100 } }),
                    "position",
                  )
                }
              />
              <Range
                label={t("framing.vertical")}
                min={0}
                max={100}
                value={doc.framing.y * 100}
                unit="%"
                onChange={(y) =>
                  update(
                    (d) => ({ ...d, framing: { ...d.framing, y: y / 100 } }),
                    "position",
                  )
                }
              />
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() =>
                  update((d) => ({
                    ...d,
                    framing: { ...d.framing, x: 0.5, y: 0.5, zoom: 1 },
                  }))
                }
              >
                <AlignCenter />
                {t("framing.center")}
              </Button>
            </Section>
          </TabsContent>
          <TabsContent value="watermark" className="space-y-6 p-4">
            <Section
              title={t("watermark.title")}
              description={t("watermark.description")}
            >
              <input
                ref={watermarkInput}
                type="file"
                accept="image/png"
                className="hidden"
                aria-label={t("watermark.upload")}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  void uploadWatermark(file);
                }}
              />
              <div className="flex items-center gap-3">
                {watermarkAvailable && (
                  <Image
                    src={`${endpoint}/media/watermark.png`}
                    alt={t("watermark.logoPreview")}
                    width={80}
                    height={80}
                    unoptimized
                    className="size-20 rounded-xl border border-dashed bg-[linear-gradient(45deg,#27272a_25%,transparent_25%),linear-gradient(-45deg,#27272a_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#27272a_75%),linear-gradient(-45deg,transparent_75%,#27272a_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0] object-contain p-2"
                  />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={watermarkBusy}
                    onClick={() => watermarkInput.current?.click()}
                  >
                    {watermarkBusy ? (
                      <LoaderCircle className="animate-spin" />
                    ) : (
                      <Droplet />
                    )}
                    {watermarkAvailable
                      ? t("watermark.change")
                      : t("watermark.upload")}
                  </Button>
                  {watermarkAvailable && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={watermarkBusy}
                      onClick={() => void removeWatermark()}
                    >
                      {t("watermark.remove")}
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("watermark.fileHint")}
              </p>
              <SwitchRow
                id="editor-watermark-enabled"
                label={t("watermark.useInClip")}
                checked={doc.watermark.enabled}
                disabled={!watermarkAvailable || watermarkBusy}
                onChange={(enabled) =>
                  update(
                    (d) => ({
                      ...d,
                      watermark: { ...d.watermark, enabled },
                    }),
                    "watermark",
                  )
                }
              />
            </Section>
            {watermarkAvailable && doc.watermark.enabled && (
              <>
                <Section title={t("watermark.positionTitle")}>
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    aria-label={t("watermark.positionTitle")}
                    className="grid w-full grid-cols-3 gap-2"
                    value={doc.watermark.position}
                    onValueChange={(position) =>
                      position &&
                      update((d) => ({
                        ...d,
                        watermark: {
                          ...d.watermark,
                          position:
                            position as EditDocument["watermark"]["position"],
                        },
                      }))
                    }
                  >
                    {(
                      [
                        "top-left",
                        "top-center",
                        "top-right",
                        "bottom-left",
                        "center",
                        "bottom-right",
                      ] as const
                    ).map((position) => (
                      <ToggleGroupItem
                        key={position}
                        value={position}
                        className="h-9 px-1 text-[11px]"
                      >
                        {t(`watermark.positions.${position}`)}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </Section>
                <Section title={t("watermark.adjustments")}>
                  <Range
                    label={t("watermark.size")}
                    min={10}
                    max={50}
                    value={doc.watermark.size}
                    unit="%"
                    onChange={(size) =>
                      update(
                        (d) => ({
                          ...d,
                          watermark: { ...d.watermark, size },
                        }),
                        "watermark-size",
                      )
                    }
                  />
                  <Range
                    label={t("watermark.transparency")}
                    min={0}
                    max={80}
                    value={doc.watermark.transparency}
                    unit="%"
                    onChange={(transparency) =>
                      update(
                        (d) => ({
                          ...d,
                          watermark: { ...d.watermark, transparency },
                        }),
                        "watermark-transparency",
                      )
                    }
                  />
                </Section>
              </>
            )}
          </TabsContent>
          <TabsContent value="broll" className="p-4">
            <BRollPanel
              doc={doc}
              asset={asset}
              endpoint={endpoint}
              time={time}
              seek={seek}
              update={update}
              selected={brollId}
              select={selectBroll}
            />
          </TabsContent>
          <TabsContent value="audio" className="space-y-6 p-4">
            <Section
              title={t("audioPanel.title")}
              description={t("audioPanel.description")}
            >
              {!asset.hasAudio && (
                <Alert>
                  <Info />
                  <AlertDescription>
                    {t("audioPanel.noTrack")}
                  </AlertDescription>
                </Alert>
              )}
              <Range
                label={t("audioPanel.volume")}
                value={doc.volume * 100}
                min={0}
                max={200}
                unit="%"
                onChange={(volume) =>
                  update((d) => ({ ...d, volume: volume / 100 }), "volume")
                }
              />
              <SwitchRow
                id="mute-export"
                label={t("audioPanel.mute")}
                checked={doc.muted}
                onChange={(muted) => update((d) => ({ ...d, muted }))}
              />
              {doc.volume > 1 && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("audioPanel.boostWarning")}
                </p>
              )}
            </Section>
          </TabsContent>
          <TabsContent value="effects" className="space-y-6 p-4">
            <Section
              title={t("effects.title")}
              description={t("effects.description")}
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() =>
                    update((d) => ({ ...d, effects: { ...DEFAULT_EFFECTS } }))
                  }
                >
                  <RotateCcw />
                  {t("effects.reset")}
                </Button>
              }
            >
              {(
                [
                  ["brightness", 40, 180, 1],
                  ["contrast", 40, 180, 1],
                  ["saturation", 0, 220, 1],
                  ["blur", 0, 8, 0.1],
                  ["hue", -180, 180, 1],
                ] as const
              ).map(([key, min, max, step]) => (
                <Range
                  key={key}
                  label={t(`effects.${key}`)}
                  value={doc.effects[key]}
                  min={min}
                  max={max}
                  step={step}
                  onChange={(value) =>
                    update(
                      (d) => ({
                        ...d,
                        effects: { ...d.effects, [key]: value },
                      }),
                      key,
                    )
                  }
                />
              ))}
            </Section>
          </TabsContent>
        </div>
      </Tabs>
    </Panel>
  );
}
