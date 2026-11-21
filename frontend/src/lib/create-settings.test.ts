import { describe, expect, it } from "vitest";

import { OUTPUT_FORMATS, normalizeOutputFormat, parseCreateSettings } from "./create-settings";

describe("parseCreateSettings", () => {
  it("keeps every well-formed setting", () => {
    const settings = {
      workflow: "trailer",
      captionTemplate: "minimal",
      hookStyle: "outlined",
      addSubtitles: false,
      outputFormat: "original",
      includeBroll: true,
      cutLongPauses: false,
      pauseThresholdMs: 800,
      removeFillerWords: false,
      filteredWords: "um",
      lengths: { series: "long" },
      advanced: { trailer: { spoilers: "strict", target_seconds: 40, hook_title: false } },
    };
    expect(parseCreateSettings(settings)).toEqual(settings);
  });

  it("drops anything else, including keys that aren't settings", () => {
    expect(parseCreateSettings({
      workflow: "montage",
      topic: "secret",
      instructions: "secret",
      outputFormat: "square",
      pauseThresholdMs: 10,
      hookStyle: "animated",
      filteredWords: "x".repeat(2001),
      lengths: { highlights: "long", recap: "huge" },
      advanced: { montage: { a: true }, series: { "bad key": true, cold_open: { nested: true }, part_labels: false } },
    })).toEqual({ advanced: { series: { part_labels: false } } });
    expect(parseCreateSettings({ outputFormat: "gaming" })).toEqual({});
    for (const value of [null, "x", 3, []]) expect(parseCreateSettings(value)).toEqual({});
  });
});

describe("OUTPUT_FORMATS", () => {
  it("lists the five framing modes in order", () => {
    expect([...OUTPUT_FORMATS]).toEqual(["vertical", "vertical_fit", "vertical_pan", "vertical_split", "original"]);
  });
});

describe("normalizeOutputFormat", () => {
  it("reads anything that is not a current mode as vertical and keeps the five modes", () => {
    for (const value of ["gaming", null, undefined, 3, "GAMING"]) {
      expect(normalizeOutputFormat(value)).toBe("vertical");
    }
    for (const value of OUTPUT_FORMATS) {
      expect(normalizeOutputFormat(value)).toBe(value);
    }
  });
});
