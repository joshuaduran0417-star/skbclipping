"use client";

import { Fragment } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { HookTitleStyle } from "@/lib/create-settings";

export type ClipStyleTemplate = {
  id: string;
  font_family?: string;
  font_size?: number;
  font_color?: string;
  highlight_color?: string;
  background?: boolean;
  background_color?: string | null;
  word_box?: boolean;
  word_box_color?: string | null;
  uppercase?: boolean;
  stroke_color?: string | null;
  stroke_width?: number;
  shadow?: boolean;
  glow?: boolean;
  max_words_per_line?: number;
  position_y?: number;
};

export function ClipStylePreview({
  template,
  thumbnail = null,
  fontFamily,
  fontSize,
  color,
  hookStyle,
}: {
  template?: ClipStyleTemplate;
  thumbnail?: string | null;
  fontFamily?: string;
  fontSize?: number;
  color?: string;
  hookStyle: HookTitleStyle;
}) {
  const t = useTranslations("home");
  const words = t("previewCaptions").split(/\s+/);
  const highlightedWord = Math.max(0, Math.ceil(words.length / 2) - 1);
  const wordsPerLine = Math.max(1, template?.max_words_per_line ?? 4);
  const highlightColor = template?.highlight_color || "#FFE000";
  const positionY = Math.min(0.92, Math.max(0.5, template?.position_y ?? 0.78));
  const strokeWidth = Math.max(0, template?.stroke_width ?? 0);
  const resolvedFontFamily = fontFamily ?? template?.font_family ?? "TikTokSans-Regular";
  const resolvedFontSize = fontSize ?? template?.font_size ?? 24;
  const resolvedColor = color ?? template?.font_color ?? "#FFFFFF";
  const isBoldFont = /bold|black|heavy|extra|semibold/i.test(resolvedFontFamily);

  return (
    <div
      data-caption-preview
      data-caption-template={template?.id ?? "default"}
      className="relative mx-auto aspect-[9/16] w-full max-w-[180px] overflow-hidden rounded-xl bg-stone-800 shadow-inner"
    >
      {thumbnail ? (
        <div className="absolute inset-0 scale-110 bg-cover bg-center blur-[2px]" style={{ backgroundImage: `url(${thumbnail})` }} />
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,oklch(0.55_0.05_50),oklch(0.22_0.01_50))]" />
      )}
      <div aria-hidden="true" className="absolute inset-0 bg-black/25" />
      <div className="absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-black/40 to-transparent" />
      <p
        data-hook-style={hookStyle}
        className={cn(
          "absolute inset-x-2 top-[10%] mx-auto w-fit max-w-[calc(100%-1rem)] text-center text-[10px] font-bold leading-tight text-white drop-shadow",
          hookStyle === "boxed" && "rounded bg-black/75 px-1.5 py-1",
        )}
        style={hookStyle === "outlined" ? { WebkitTextStroke: "0.7px #FACC15", paintOrder: "stroke fill" } : undefined}
      >
        {hookStyle === "highlight"
          ? <>{t("previewHook").split(" ").map((word, index) => <span key={`${word}-${index}`} className={index === 2 ? "text-yellow-300" : undefined}>{word} </span>)}</>
          : t("previewHook")}
      </p>
      <p
        data-caption-sample
        className="absolute inset-x-2 -translate-y-1/2 text-center leading-snug"
        style={{
          top: `${positionY * 100}%`,
          color: resolvedColor,
          fontFamily: `'${resolvedFontFamily}', system-ui, sans-serif`,
          fontSize: `${Math.max(Math.min(resolvedFontSize * 0.5, 18), 10)}px`,
          fontWeight: isBoldFont ? 700 : 400,
          textTransform: template?.uppercase ? "uppercase" : "none",
          backgroundColor: template?.background ? template.background_color || "#00000080" : "transparent",
          padding: template?.background ? "0.12em 0.3em" : undefined,
          borderRadius: template?.background ? "0.2em" : undefined,
          WebkitTextStroke: strokeWidth ? `${Math.min(strokeWidth, 4) * 0.2}px ${template?.stroke_color || "#000000"}` : undefined,
          paintOrder: "stroke fill",
          textShadow: template?.glow
            ? `0 0 8px ${highlightColor}, 0 0 3px ${highlightColor}`
            : template?.shadow
              ? "0 2px 6px rgba(0,0,0,0.8), 0 0 2px rgba(0,0,0,0.9)"
              : undefined,
        }}
      >
        {words.map((word, index) => (
          <Fragment key={`${word}-${index}`}>
            <span
              data-caption-word={index === highlightedWord ? "highlight" : undefined}
              style={index === highlightedWord ? {
                color: highlightColor,
                backgroundColor: template?.word_box ? template.word_box_color || highlightColor : undefined,
                borderRadius: template?.word_box ? "0.2em" : undefined,
                padding: template?.word_box ? "0 0.12em" : undefined,
              } : undefined}
            >
              {word}
            </span>
            {index < words.length - 1 && (index % wordsPerLine === wordsPerLine - 1 ? <br /> : " ")}
          </Fragment>
        ))}
      </p>
    </div>
  );
}
