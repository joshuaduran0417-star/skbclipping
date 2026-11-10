import { beforeEach, expect, it, vi } from "vitest";

import LegacyLibraryPage from "./page";

const navigation = vi.hoisted(() => ({ redirect: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: navigation.redirect,
}));

beforeEach(() => {
  navigation.redirect.mockReset();
});

it("redirects the old list URL to the library", () => {
  LegacyLibraryPage();
  expect(navigation.redirect).toHaveBeenCalledWith("/library");
});
