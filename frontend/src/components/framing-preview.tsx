"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { OutputFormat } from "@/lib/create-settings";

export type FramingKind = OutputFormat | "gaming";

export function FramingGlyph({ kind }: { kind: FramingKind }) {
  return (
    <span className="flex h-12 items-center justify-center rounded-lg bg-muted" aria-hidden>
      {kind === "original" ? (
        <span className="h-6 w-10 rounded-[3px] border-2 border-foreground/70" />
      ) : kind === "gaming" ? (
        <span className="flex h-9 w-5 flex-col gap-0.5 rounded-[3px] border-2 border-foreground/70 p-0.5">
          <span className="h-2 w-full rounded-[1px] bg-foreground/30" />
          <span className="flex-1 rounded-[1px] bg-brand/50" />
        </span>
      ) : kind === "vertical_fit" ? (
        <span className="flex h-9 w-5 items-center rounded-[3px] border-2 border-foreground/70"><span className="h-3 w-full bg-foreground/30" /></span>
      ) : kind === "vertical_split" ? (
        <span className="flex h-9 w-5 flex-col gap-0.5 rounded-[3px] border-2 border-foreground/70 p-0.5"><span className="flex-1 rounded-[1px] bg-foreground/30" /><span className="flex-1 rounded-[1px] bg-foreground/30" /></span>
      ) : (
        <span className="relative flex h-9 w-5 items-center justify-center rounded-[3px] border-2 border-foreground/70">
          <span className={cn("size-2 rounded-full bg-brand", kind === "vertical_pan" && "motion-safe:animate-[pulse_1.4s_ease-in-out_infinite]")} />
        </span>
      )}
    </span>
  );
}

export function FramingPreview({
  kind,
  thumbnail,
}: {
  kind: FramingKind;
  thumbnail: string | null;
}) {
  const t = useTranslations("home");
  const original = kind === "original";
  const split = kind === "vertical_split";
  const gaming = kind === "gaming";
  const fit = kind === "vertical_fit";
  const pan = kind === "vertical_pan";
  const sceneStyle = thumbnail ? { backgroundImage: `url("${thumbnail}")` } : undefined;

  return (
    <div className="w-full">
      <div
        data-testid="framing-preview"
        data-framing={kind}
        aria-label={`${t("livePreview")}: ${t(`framingOptions.${kind}.label`)}`}
        className={cn(
          "relative mx-auto overflow-hidden rounded-lg border border-white/20 bg-[radial-gradient(ellipse_at_55%_38%,#bd9874_0%,#775b4c_28%,#343944_68%,#1d222b_100%)] shadow-lg",
          original ? "aspect-video w-full" : "aspect-[9/16] w-[88px]",
        )}
      >
        {thumbnail && (
          <div
            aria-hidden="true"
            className={cn("absolute inset-0 bg-cover bg-center", fit && "scale-110 blur-sm")}
            style={sceneStyle}
          />
        )}
        {gaming && (
          <div className="absolute inset-0 flex flex-col bg-black">
            <div
              data-gaming-camera="true"
              className="relative h-1/3 shrink-0 overflow-hidden border-b border-white/40 bg-[radial-gradient(ellipse_at_50%_25%,#bd9874_0%,#775b4c_42%,#303541_100%)]"
            >
              <div className="absolute left-1/2 top-[14%] size-[30%] -translate-x-1/2 rounded-full bg-[#d1a283] shadow-[0_22px_0_16px_#303541]" />
              <div className="absolute left-[8%] top-[8%] h-[12%] w-[18%] rounded-full border border-white/35 bg-black/55" />
              <div className="absolute right-[5%] top-[7%] h-[7%] w-[22%] rounded-sm bg-white/25" />
            </div>
            <div
              data-gaming-gameplay="true"
              className="relative min-h-0 flex-1 overflow-hidden bg-[linear-gradient(145deg,#102934_0%,#246858_42%,#162634_100%)]"
            >
              <div className="absolute inset-x-0 top-0 h-[11%] bg-black/55" />
              <div className="absolute left-[5%] top-[3%] h-[6%] w-[18%] rounded-full bg-emerald-300/80" />
              <div className="absolute right-[5%] top-[3%] h-[6%] w-[28%] rounded-sm bg-white/40" />
              <div className="absolute bottom-[8%] left-[5%] h-[8%] w-[24%] rounded-sm bg-sky-300/60" />
              <div className="absolute bottom-[8%] right-[5%] h-[8%] w-[20%] rounded-sm bg-orange-300/70" />
            </div>
          </div>
        )}
        {fit && (
          <div className="absolute inset-0 flex items-center bg-black/20">
            <div className="relative h-[32%] w-full overflow-hidden border-y border-white/40 bg-black/10">
              {thumbnail && (
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-center bg-no-repeat"
                  style={{ ...sceneStyle, backgroundSize: "contain" }}
                />
              )}
            </div>
          </div>
        )}
        {split ? (
          <div className="absolute inset-0 flex flex-col gap-[2px] bg-black p-[3px]">
            {[0, 1].map((speaker) => (
              <div
                key={speaker}
                aria-hidden="true"
                className="relative min-h-0 flex-1 overflow-hidden rounded-sm bg-[radial-gradient(ellipse_at_50%_35%,#d1a283_0%,#806351_38%,#343944_100%)]"
              >
                {thumbnail && (
                  <div
                    className="absolute inset-0 bg-cover"
                    style={{ ...sceneStyle, backgroundPosition: speaker === 0 ? "50% 35%" : "50% 65%" }}
                  />
                )}
              </div>
            ))}
          </div>
        ) : original ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="h-2/3 w-1/2 rounded-full bg-white/10" />
          </div>
        ) : (
          <>
            {!thumbnail && !gaming && (
              <div className={cn(
                "absolute left-1/2 top-[27%] size-[28%] -translate-x-1/2 rounded-full bg-[#d1a283] shadow-[0_24px_0_16px_#303541]",
                fit && "top-[15%] size-[22%] shadow-[0_16px_0_10px_#303541]",
              )} />
            )}
            {pan && (
              <div aria-hidden="true" className="absolute inset-y-[18%] left-[18%] w-[64%] rounded border-2 border-dashed border-white/80 bg-white/10" />
            )}
          </>
        )}
        <div className={cn("absolute inset-x-1 bottom-[10%] flex justify-center", gaming && "bottom-[5%]")}>
          <span className="rounded bg-black/70 px-1 py-0.5 text-[7px] font-bold text-white">SUBTITLES</span>
        </div>
      </div>
      <p className="mt-1 text-center text-[10px] font-medium text-muted-foreground">
        {t(`framingOptions.${kind}.label`)}
      </p>
      <p className="mx-auto mt-0.5 max-w-36 text-center text-[10px] leading-snug text-muted-foreground">
        {t(`framingOptions.${kind}.hint`)}
      </p>
    </div>
  );
}
