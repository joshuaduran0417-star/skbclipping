// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeLayout, parseGamingLayoutConfig, type GamingLayoutResult, type GamingRect } from "./layout";

const CASES = [
  "default-split-webcam-corner",
  "overlap-forces-contain-blur",
  "center-mode-cover",
  "black-fill",
  "camera-zoom-1-5",
  "portrait-source-1080x1920",
  "odd-source-dimensions",
  "hud-margin",
  "custom-captions-y",
  "share-20-80",
  "odd-offset-half-width-gameplay",
  "odd-offset-720p-share-20",
];

interface Fixture {
  name: string;
  source: { width: number; height: number };
  config: unknown;
  expect: GamingLayoutResult;
}

function loadFixture(name: string): Fixture {
  const url = new URL(`../../../../shared/fixtures/gaming-layout/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as Fixture;
}

function expectEvenInside(rect: GamingRect, canvas: { width: number; height: number }) {
  for (const value of [rect.x, rect.y, rect.width, rect.height]) {
    expect(Number.isInteger(value)).toBe(true);
    expect(value % 2).toBe(0);
  }
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.y).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(canvas.width);
  expect(rect.y + rect.height).toBeLessThanOrEqual(canvas.height);
}

describe("computeLayout fixtures", () => {
  it.each(CASES)("%s matches the shared fixture", (name) => {
    const fixture = loadFixture(name);
    expect(fixture.name).toBe(name);
    const config = parseGamingLayoutConfig(fixture.config);
    expect(computeLayout(fixture.source.width, fixture.source.height, config)).toEqual(fixture.expect);
  });

  it.each(CASES)("%s keeps every rectangle even and inside its bounds", (name) => {
    const fixture = loadFixture(name);
    const result = computeLayout(fixture.source.width, fixture.source.height, parseGamingLayoutConfig(fixture.config));
    expect(Number.isInteger(result.caption_y) && result.caption_y % 2 === 0).toBe(true);
    for (const region of [result.camera, result.gameplay]) {
      expectEvenInside(region.area, result.canvas);
      expectEvenInside(region.image, result.canvas);
      expectEvenInside(region.crop, fixture.source);
      expect(region.image.x).toBeGreaterThanOrEqual(region.area.x);
      expect(region.image.y).toBeGreaterThanOrEqual(region.area.y);
      expect(region.image.x + region.image.width).toBeLessThanOrEqual(region.area.x + region.area.width);
      expect(region.image.y + region.image.height).toBeLessThanOrEqual(region.area.y + region.area.height);
    }
    expect(result.camera.image).toEqual(result.camera.area);
    const config = parseGamingLayoutConfig(fixture.config);
    if (!result.overlap && config.gameplay_mode === "center") {
      expect(result.gameplay.image).toEqual(result.gameplay.area);
    }
  });

  it("forces contain and blur when the camera covers the gameplay", () => {
    const fixture = loadFixture("overlap-forces-contain-blur");
    const config = parseGamingLayoutConfig(fixture.config);
    expect(config.gameplay_mode).toBe("center");
    expect(config.fill).toBe("black");
    const result = computeLayout(fixture.source.width, fixture.source.height, config);
    expect(result.overlap).toBe(true);
    expect(result.fill).toBe("blur");
    expect(result.gameplay.image).not.toEqual(result.gameplay.area);
  });
});

describe("parseGamingLayoutConfig", () => {
  const valid = () => structuredClone(loadFixture("default-split-webcam-corner").config) as Record<string, unknown>;

  it("accepts the fixture config and assumes v1 when schema_version is missing", () => {
    const config = valid();
    delete config.schema_version;
    expect(parseGamingLayoutConfig(config).schema_version).toBe(1);
  });

  it.each([
    ["schema_version 2", (c: Record<string, unknown>) => (c.schema_version = 2)],
    ["extra field", (c: Record<string, unknown>) => (c.layout = "pip")],
    ["camera_zoom 1.6", (c: Record<string, unknown>) => (c.camera_zoom = 1.6)],
    ["rect x + width > 1", (c: Record<string, unknown>) => (c.camera_rect = { x: 0.8, y: 0, width: 0.3, height: 0.2 })],
    ["hud_margin 0.3", (c: Record<string, unknown>) => (c.hud_margin = 0.3)],
    ["captions_y 1.5", (c: Record<string, unknown>) => (c.captions_y = 1.5)],
    ["camera_share 0.5", (c: Record<string, unknown>) => (c.camera_share = 0.5)],
  ])("rejects %s", (_label, mutate) => {
    const config = valid();
    mutate(config);
    expect(() => parseGamingLayoutConfig(config)).toThrow(Error);
  });

  it("rejects a non-object", () => {
    expect(() => parseGamingLayoutConfig(null)).toThrow(Error);
    expect(() => parseGamingLayoutConfig([])).toThrow(Error);
  });
});

describe("degenerate windows and epsilon edges", () => {
  const TOO_SMALL = "gaming layout: window smaller than 2px";
  const valid = () => structuredClone(loadFixture("default-split-webcam-corner").config) as Record<string, unknown>;
  const parse = (changes: Record<string, unknown>) => parseGamingLayoutConfig({ ...valid(), ...changes });

  it("has the twelve shared fixtures covered", () => {
    expect(CASES).toHaveLength(12);
  });

  it("keeps gameplay image offsets even when the leftover is not a multiple of four", () => {
    for (const [name, y] of [
      ["odd-offset-half-width-gameplay", 822],
      ["odd-offset-720p-share-20", 544],
    ] as const) {
      const fixture = loadFixture(name);
      const image = computeLayout(fixture.source.width, fixture.source.height, parseGamingLayoutConfig(fixture.config))
        .gameplay.image;
      expect(image.y).toBe(y);
      expect(image.x % 2).toBe(0);
      expect(image.y % 2).toBe(0);
    }
  });

  it("throws on a 1x1 source", () => {
    expect(() => computeLayout(1, 1, parse({}))).toThrow(TOO_SMALL);
  });

  it("accepts a tiny gameplay_rect but throws at compute time", () => {
    const config = parse({ gameplay_rect: { x: 0, y: 0.3, width: 0.0005, height: 0.7 } });
    expect(() => computeLayout(1920, 1080, config)).toThrow(TOO_SMALL);
  });

  it("throws on a tiny camera_rect", () => {
    const config = parse({ camera_rect: { x: 0.6, y: 0.05, width: 0.0005, height: 0.25 } });
    expect(() => computeLayout(1920, 1080, config)).toThrow(TOO_SMALL);
  });

  it("does not throw for the hud-margin fixture", () => {
    const fixture = loadFixture("hud-margin");
    expect(() =>
      computeLayout(fixture.source.width, fixture.source.height, parseGamingLayoutConfig(fixture.config)),
    ).not.toThrow();
  });

  it("accepts a rect edge within epsilon and rejects one beyond it", () => {
    expect(() => parse({ camera_rect: { x: 0.6, y: 0.05, width: 0.4 + 5e-10, height: 0.25 } })).not.toThrow();
    expect(() => parse({ camera_rect: { x: 0.6, y: 0.05, width: 0.4 + 2e-9, height: 0.25 } })).toThrow(Error);
  });

  it("does not treat float-touching edges as an overlap", () => {
    // 0.1 + 0.2 === 0.30000000000000004: the rects only touch.
    const config = parse({
      camera_rect: { x: 0.6, y: 0.1, width: 0.35, height: 0.2 },
      gameplay_rect: { x: 0, y: 0.3, width: 1, height: 0.7 },
      gameplay_mode: "center",
      fill: "black",
    });
    const result = computeLayout(1920, 1080, config);
    expect(result.overlap).toBe(false);
    expect(result.fill).toBe("black");
  });
});
