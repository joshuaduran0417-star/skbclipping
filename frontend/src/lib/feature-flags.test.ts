import { expect, it } from "vitest";

import { isFeatureOn, parseFeatureFlags } from "./feature-flags";

it("keeps only boolean flags", () => {
  expect(parseFeatureFlags({ platform: "web", flags: { gaming: true, x: "y", n: 1, off: false } })).toEqual({ gaming: true, off: false });
});

it.each([[null], [[]], [{ flags: [] }], [{ flags: null }], [{}], ["flags"], [undefined]])("returns no flags for %j", (input) => {
  expect(parseFeatureFlags(input)).toEqual({});
});

it("B3: isFeatureOn is true only for a real boolean true", () => {
  expect(isFeatureOn({ gaming: true }, "gaming")).toBe(true);
  expect(isFeatureOn({ gaming: false }, "gaming")).toBe(false);
  expect(isFeatureOn({ gaming: "true" } as unknown as Record<string, boolean>, "gaming")).toBe(false);
  expect(isFeatureOn({ gaming: 1 } as unknown as Record<string, boolean>, "gaming")).toBe(false);
  expect(isFeatureOn({}, "gaming")).toBe(false);
  expect(isFeatureOn(null, "gaming")).toBe(false);
  expect(isFeatureOn(undefined, "gaming")).toBe(false);
  expect(isFeatureOn(parseFeatureFlags({}), "gaming")).toBe(false);
});
