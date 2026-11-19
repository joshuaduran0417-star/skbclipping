import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import shellMessages from "../../../messages/en/shell.json";

const state = vi.hoisted(() => ({
  anonymous: false,
  sessionThrows: false,
  getServerSession: vi.fn(),
  fetchBackend: vi.fn(),
}));

vi.mock("@/server/session", () => ({
  getServerSession: async () => {
    state.getServerSession();
    if (state.sessionThrows) throw new Error("auth down");
    return state.anonymous ? null : { user: { id: "user-1" } };
  },
}));

vi.mock("@/server/backend-api", () => ({
  fetchBackend: (...args: unknown[]) => state.fetchBackend(...args),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/components/app/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div data-testid="shell">{children}</div>,
}));

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) =>
    key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], shellMessages) as string,
}));

import GamingLayout from "./layout";
import GamingPage from "./page";

beforeEach(() => {
  state.anonymous = false;
  state.sessionThrows = false;
  state.getServerSession.mockClear();
  state.fetchBackend.mockReset();
  state.fetchBackend.mockResolvedValue(Response.json({ platform: "web", flags: { gaming: true } }));
});

afterEach(() => cleanup());

it("B4: without a session the layout calls notFound and never reaches the backend", async () => {
  state.anonymous = true;
  await expect(GamingLayout({ children: <p>x</p> })).rejects.toThrow("NEXT_NOT_FOUND");
  expect(state.fetchBackend).not.toHaveBeenCalled();
});

it.each([
  ["the backend answers not-ok even with gaming true", () => Response.json({ platform: "web", flags: { gaming: true } }, { status: 500 })],
  ["the backend request throws", () => { throw new Error("network down"); }],
  ["the body is not JSON", () => new Response("<html>", { status: 200 })],
  ["gaming is false", () => Response.json({ platform: "web", flags: { gaming: false } })],
  ["gaming is a string", () => Response.json({ platform: "web", flags: { gaming: "true" } })],
])("B5: notFound when %s", async (_label, respond) => {
  state.fetchBackend.mockImplementation(async () => respond());
  await expect(GamingLayout({ children: <p>x</p> })).rejects.toThrow("NEXT_NOT_FOUND");
});

it("B5: notFound when the session lookup throws", async () => {
  state.sessionThrows = true;
  await expect(GamingLayout({ children: <p>x</p> })).rejects.toThrow("NEXT_NOT_FOUND");
  expect(state.fetchBackend).not.toHaveBeenCalled();
});

it("B6: with the flag on, wraps in AppShell and the page is an honest intro with no controls", async () => {
  render(await GamingLayout({ children: await GamingPage() }));
  expect(state.fetchBackend).toHaveBeenCalledWith(
    "/feature-flags",
    expect.objectContaining({ method: "GET", userId: "user-1", cache: "no-store" }),
  );
  const shell = screen.getByTestId("shell");
  expect(shell).toContainElement(screen.getByRole("heading", { level: 1, name: "Gaming" }));
  expect(screen.getByText(shellMessages.gaming.intro)).toBeInTheDocument();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  expect(screen.queryAllByRole("link")).toHaveLength(0);
  expect(screen.queryAllByRole("textbox")).toHaveLength(0);
});
