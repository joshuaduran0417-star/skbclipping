/**
 * `GamingLayoutConfig` v1 and the pure `computeLayout` geometry.
 *
 * Mirror of `backend/src/gaming/layout.py`; both are checked against the same
 * fixtures in `shared/fixtures/gaming-layout`. Keep the order of every float
 * operation identical on both sides. Every output coordinate is an even
 * integer: `E(v) = floor(v / 2) * 2`.
 */

export const GAMING_CANVAS_WIDTH = 1080;
export const GAMING_CANVAS_HEIGHT = 1920;

const EPSILON = 1e-9;
const CAMERA_SHARES = [0.2, 0.3, 0.4] as const;

export interface GamingRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GamingLayoutConfig {
  schema_version?: 1;
  camera_rect: GamingRect;
  gameplay_rect: GamingRect;
  camera_share?: 0.2 | 0.3 | 0.4;
  camera_zoom?: number;
  gameplay_mode?: "full" | "center";
  fill?: "blur" | "black";
  hud_margin?: number;
  captions_y?: number;
  locked?: boolean;
}

export interface GamingLayoutRegion {
  area: GamingRect;
  crop: GamingRect;
  image: GamingRect;
}

export interface GamingLayoutResult {
  schema_version: 1;
  canvas: { width: number; height: number };
  camera: GamingLayoutRegion;
  gameplay: GamingLayoutRegion;
  fill: "blur" | "black";
  caption_y: number;
  overlap: boolean;
}

const WINDOW_TOO_SMALL = "gaming layout: window smaller than 2px";

type Window = [number, number, number, number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectExtraKeys(value: Record<string, unknown>, allowed: string[], where: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${where}: unknown field "${key}"`);
  }
}

function numberIn(value: unknown, where: string, min: number, max: number, minExclusive = false): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${where} must be a finite number`);
  }
  if (minExclusive ? value <= min : value < min) {
    throw new Error(`${where} must be ${minExclusive ? "greater than" : "at least"} ${min}`);
  }
  if (value > max) throw new Error(`${where} must be at most ${max}`);
  return value;
}

function parseRect(value: unknown, where: string): GamingRect {
  if (!isRecord(value)) throw new Error(`${where} must be an object`);
  rejectExtraKeys(value, ["x", "y", "width", "height"], where);
  const rect = {
    x: numberIn(value.x, `${where}.x`, 0, 1),
    y: numberIn(value.y, `${where}.y`, 0, 1),
    width: numberIn(value.width, `${where}.width`, 0, 1, true),
    height: numberIn(value.height, `${where}.height`, 0, 1, true),
  };
  if (rect.x + rect.width > 1 + EPSILON) throw new Error(`${where}: x + width must not exceed 1`);
  if (rect.y + rect.height > 1 + EPSILON) throw new Error(`${where}: y + height must not exceed 1`);
  return rect;
}

function oneOf<T extends string | number>(value: unknown, where: string, allowed: readonly T[]): T {
  const match = allowed.find((option) => option === value);
  if (match === undefined) throw new Error(`${where} must be one of ${allowed.join(", ")}`);
  return match;
}

/** Validate an untrusted value and return it with every default filled in. */
export function parseGamingLayoutConfig(value: unknown): GamingLayoutConfig {
  if (!isRecord(value)) throw new Error("config must be an object");
  rejectExtraKeys(
    value,
    [
      "schema_version",
      "camera_rect",
      "gameplay_rect",
      "camera_share",
      "camera_zoom",
      "gameplay_mode",
      "fill",
      "hud_margin",
      "captions_y",
      "locked",
    ],
    "config",
  );
  if (value.schema_version !== undefined && value.schema_version !== 1) {
    throw new Error("config.schema_version must be 1");
  }
  if (value.locked !== undefined && typeof value.locked !== "boolean") {
    throw new Error("config.locked must be a boolean");
  }
  return {
    schema_version: 1,
    camera_rect: parseRect(value.camera_rect, "config.camera_rect"),
    gameplay_rect: parseRect(value.gameplay_rect, "config.gameplay_rect"),
    camera_share:
      value.camera_share === undefined ? 0.3 : oneOf(value.camera_share, "config.camera_share", CAMERA_SHARES),
    camera_zoom: value.camera_zoom === undefined ? 1 : numberIn(value.camera_zoom, "config.camera_zoom", 1, 1.5),
    gameplay_mode:
      value.gameplay_mode === undefined
        ? "full"
        : oneOf(value.gameplay_mode, "config.gameplay_mode", ["full", "center"] as const),
    fill: value.fill === undefined ? "blur" : oneOf(value.fill, "config.fill", ["blur", "black"] as const),
    hud_margin: value.hud_margin === undefined ? 0 : numberIn(value.hud_margin, "config.hud_margin", 0, 0.2),
    captions_y: value.captions_y === undefined ? 0.8 : numberIn(value.captions_y, "config.captions_y", 0, 1),
    locked: value.locked === undefined ? false : value.locked,
  };
}

function even(value: number): number {
  return Math.floor(value / 2) * 2;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

function requireWindow(width: number, height: number): void {
  if (width < 2 || height < 2) throw new Error(WINDOW_TOO_SMALL);
}

function snap(cx: number, cy: number, ww: number, wh: number, sourceW: number, sourceH: number): GamingRect {
  const px = even(clamp(cx - ww / 2, 0, sourceW - ww));
  const py = even(clamp(cy - wh / 2, 0, sourceH - wh));
  const width = even(ww);
  const height = even(wh);
  requireWindow(width, height);
  return { x: px, y: py, width, height };
}

function matchAspect(window: Window, aspect: number, sourceW: number, sourceH: number): GamingRect {
  const [wx, wy, ww, wh] = window;
  const cx = wx + ww / 2;
  const cy = wy + wh / 2;
  let ww2: number;
  let wh2: number;
  if (ww / wh > aspect) {
    ww2 = wh * aspect;
    wh2 = wh;
  } else {
    ww2 = ww;
    wh2 = ww / aspect;
  }
  return snap(cx, cy, ww2, wh2, sourceW, sourceH);
}

function rectsOverlap(a: GamingRect, b: GamingRect): boolean {
  const overlapW = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapH = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return overlapW > EPSILON && overlapH > EPSILON;
}

/**
 * Pixel rectangles for the camera and gameplay areas of the 1080x1920 canvas.
 * Throws when any window would be under 2 px.
 */
export function computeLayout(
  sourceWidth: number,
  sourceHeight: number,
  config: GamingLayoutConfig,
): GamingLayoutResult {
  requireWindow(sourceWidth, sourceHeight);
  const cameraShare = config.camera_share ?? 0.3;
  const cameraZoom = config.camera_zoom ?? 1;
  const gameplayMode = config.gameplay_mode ?? "full";
  const configFill = config.fill ?? "blur";
  const margin = config.hud_margin ?? 0;
  const captionsY = config.captions_y ?? 0.8;

  const cameraH = even(cameraShare * GAMING_CANVAS_HEIGHT);
  const cameraArea: GamingRect = { x: 0, y: 0, width: GAMING_CANVAS_WIDTH, height: cameraH };
  const gameplayArea: GamingRect = {
    x: 0,
    y: cameraH,
    width: GAMING_CANVAS_WIDTH,
    height: GAMING_CANVAS_HEIGHT - cameraH,
  };

  // Camera window: rect in source px, zoomed around its centre, cover-matched.
  const cam = config.camera_rect;
  const camX = cam.x * sourceWidth;
  const camY = cam.y * sourceHeight;
  const camW = cam.width * sourceWidth;
  const camH = cam.height * sourceHeight;
  const camCx = camX + camW / 2;
  const camCy = camY + camH / 2;
  const zoomW = camW / cameraZoom;
  const zoomH = camH / cameraZoom;
  const zoomX = clamp(camCx - zoomW / 2, 0, sourceWidth - zoomW);
  const zoomY = clamp(camCy - zoomH / 2, 0, sourceHeight - zoomH);
  const cameraCrop = matchAspect(
    [zoomX, zoomY, zoomW, zoomH],
    cameraArea.width / cameraArea.height,
    sourceWidth,
    sourceHeight,
  );

  // Gameplay window: rect inset by hud_margin, in source px.
  const game = config.gameplay_rect;
  const gameX = game.x + game.width * margin;
  const gameY = game.y + game.height * margin;
  const gameW = game.width * (1 - 2 * margin);
  const gameH = game.height * (1 - 2 * margin);
  const window: Window = [gameX * sourceWidth, gameY * sourceHeight, gameW * sourceWidth, gameH * sourceHeight];

  const overlap = rectsOverlap(config.camera_rect, config.gameplay_rect);
  const mode = overlap ? "full" : gameplayMode;
  const fill = overlap ? "blur" : configFill;

  let gameplayCrop: GamingRect;
  let gameplayImage: GamingRect;
  if (mode === "full") {
    const [wx, wy, ww, wh] = window;
    gameplayCrop = snap(wx + ww / 2, wy + wh / 2, ww, wh, sourceWidth, sourceHeight);
    const scale = Math.min(gameplayArea.width / gameplayCrop.width, gameplayArea.height / gameplayCrop.height);
    const imageW = even(gameplayCrop.width * scale);
    const imageH = even(gameplayCrop.height * scale);
    requireWindow(imageW, imageH);
    gameplayImage = {
      x: gameplayArea.x + even((gameplayArea.width - imageW) / 2),
      y: gameplayArea.y + even((gameplayArea.height - imageH) / 2),
      width: imageW,
      height: imageH,
    };
  } else {
    gameplayCrop = matchAspect(window, gameplayArea.width / gameplayArea.height, sourceWidth, sourceHeight);
    gameplayImage = { ...gameplayArea };
  }

  return {
    schema_version: 1,
    canvas: { width: GAMING_CANVAS_WIDTH, height: GAMING_CANVAS_HEIGHT },
    camera: { area: cameraArea, crop: cameraCrop, image: { ...cameraArea } },
    gameplay: { area: gameplayArea, crop: gameplayCrop, image: gameplayImage },
    fill,
    caption_y: even(captionsY * GAMING_CANVAS_HEIGHT),
    overlap,
  };
}
