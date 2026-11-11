import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell } from "./app-shell";

const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/library",
  useRouter: () => ({ push: router.push, refresh: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1", name: "Ada", email: "ada@example.com" } }, isPending: false }),
  signOut: vi.fn(),
}));

let workflowsEnabled: boolean;

beforeEach(() => {
  workflowsEnabled = true;
  router.push.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/tasks/workflows")) {
      return Response.json({
        enabled: workflowsEnabled,
        workflows: ["highlights", "series", "topic", "recap", "trailer"].map((id) => ({ id, available: workflowsEnabled || id === "highlights", min_source_seconds: 0 })),
        topic_max_chars: 120,
        instructions_max_chars: 500,
      });
    }
    if (url.includes("billing-summary")) return Response.json({ monetization_enabled: false });
    if (url.includes("/api/tasks")) return Response.json({ tasks: [] });
    if (url.includes("announcements")) return Response.json({ announcements: [] });
    if (url.includes("social")) return Response.json({ enabled: false });
    return Response.json({});
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function openPalette() {
  render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  fireEvent.keyDown(window, { key: "k", metaKey: true });
}

it("routes app creation links to the dedicated create page", async () => {
  render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  const createLinks = await screen.findAllByRole("link", { name: "Create" });
  const liveLinks = await screen.findAllByRole("link", { name: "Live" });
  const newGenerationLinks = await screen.findAllByRole("link", { name: /New generation/ });
  expect(createLinks.length).toBeGreaterThan(0);
  expect(liveLinks.length).toBeGreaterThan(0);
  expect(liveLinks.every((link) => link.getAttribute("href") === "/live")).toBe(true);
  expect(newGenerationLinks.length).toBeGreaterThan(0);
  for (const link of [...createLinks, ...newGenerationLinks]) {
    expect(link).toHaveAttribute("href", "/create");
  }
});

it("keeps account settings and sign out available from the profile menu", async () => {
  render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  fireEvent.keyDown(screen.getAllByTestId("profile-menu-trigger")[0], { key: "Enter" });

  const menu = await screen.findByRole("menu");
  expect(within(menu).getByText("Ada")).toBeInTheDocument();
  expect(within(menu).getByText("ada@example.com")).toBeInTheDocument();
  expect(within(menu).getByRole("menuitem", { name: "Account & profile" })).toHaveAttribute("href", "/settings/account");
  expect(within(menu).getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
});

it("shows search in the desktop sidebar and the profile row at its bottom", () => {
  render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });

  const profileRow = screen.getByTestId("desktop-profile-row");
  expect(within(profileRow).getByText("Ada")).toBeInTheDocument();
  expect(within(profileRow).getByText("ada@example.com")).toBeInTheDocument();
  expect(within(profileRow).getByRole("button", { name: "Switch light/dark theme" })).toBeInTheDocument();
  expect(within(screen.getByRole("complementary")).getByRole("button", { name: "Search generations" })).toBeInTheDocument();
  expect(screen.getAllByTestId("profile-menu-trigger")).toHaveLength(2);
});

it("offers a shortcut to each workflow in the command palette", async () => {
  openPalette();
  expect(await screen.findByRole("option", { name: /New series/ })).toBeInTheDocument();
  for (const label of ["New topic search", "New recap", "New trailer"]) {
    expect(screen.getByRole("option", { name: new RegExp(label) })).toBeInTheDocument();
  }

  fireEvent.change(screen.getByRole("textbox"), { target: { value: "recap" } });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
  expect(router.push).toHaveBeenCalledWith("/create?workflow=recap");
});

it("offers the Live recordings page in the command palette", async () => {
  openPalette();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Live" } });
  const live = await screen.findByRole("option", { name: /Live/ });
  expect(live).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
  expect(router.push).toHaveBeenCalledWith("/live");
});

it("leaves the shortcuts out when workflows are not enabled", async () => {
  workflowsEnabled = false;
  openPalette();
  expect(await screen.findByRole("option", { name: /New generation/ })).toBeInTheDocument();
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("/api/tasks/workflows"))).toBe(true));
  await act(async () => {});
  expect(screen.queryByRole("option", { name: /New series/ })).not.toBeInTheDocument();
});
