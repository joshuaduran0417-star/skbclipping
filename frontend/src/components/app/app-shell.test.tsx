import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import * as billingSummaryHook from "@/hooks/use-billing-summary";
import { resetFeatureFlagsCache } from "@/hooks/use-feature-flags";
import { AppShell } from "./app-shell";

const router = vi.hoisted(() => ({ push: vi.fn() }));
const mockNavigation = vi.hoisted(() => ({ pathname: "/library" }));
const mockUser = vi.hoisted(() => ({
  id: "user-1",
  name: "Ada",
  email: "ada@example.com",
  is_admin: false,
}));
const mockAuthState = vi.hoisted(() => ({ signedIn: true, pending: false }));
const mockBillingSummary = vi.hoisted(() => ({
  monetization_enabled: false,
  plan: "self_host",
  usage_minutes: 0,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mockNavigation.pathname,
  useRouter: () => ({ push: router.push, refresh: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({
    data: mockAuthState.signedIn ? { user: mockUser } : null,
    isPending: mockAuthState.pending,
  }),
  signOut: vi.fn(),
}));

let workflowsEnabled: boolean;
let featureFlagsResponse: () => Promise<Response>;
const flagsBody = (gaming: boolean) => ({ platform: "web", flags: { gaming } });

beforeEach(() => {
  workflowsEnabled = true;
  featureFlagsResponse = async () => Response.json(flagsBody(false));
  resetFeatureFlagsCache();
  mockBillingSummary.plan = "self_host";
  mockBillingSummary.usage_minutes = 13;
  mockNavigation.pathname = "/library";
  mockUser.is_admin = false;
  mockAuthState.signedIn = true;
  mockAuthState.pending = false;
  window.localStorage.clear();
  router.push.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/feature-flags")) return featureFlagsResponse();
    if (url.includes("/api/tasks/workflows")) {
      return Response.json({
        enabled: workflowsEnabled,
        workflows: ["highlights", "series", "topic", "recap", "trailer"].map((id) => ({ id, available: workflowsEnabled || id === "highlights", min_source_seconds: 0 })),
        topic_max_chars: 120,
        instructions_max_chars: 500,
      });
    }
    if (url.includes("billing-summary")) return Response.json(mockBillingSummary);
    if (url.includes("/api/tasks")) return Response.json({ tasks: [] });
    if (url.includes("announcements")) return Response.json({ announcements: [] });
    if (url.includes("social")) return Response.json({ enabled: false });
    return Response.json({});
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderShellWithoutLiveNotice() {
  render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
}

async function openPalette() {
  await renderShellWithoutLiveNotice();
  fireEvent.keyDown(window, { key: "k", metaKey: true });
}

it("routes app creation links to the dedicated create page", async () => {
  await renderShellWithoutLiveNotice();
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

it("shows the admin destination in mobile navigation for admin accounts", async () => {
  mockUser.is_admin = true;
  await renderShellWithoutLiveNotice();

  const mobileNav = screen.getByRole("navigation", { name: "Mobile navigation" });
  expect(within(mobileNav).getByRole("link", { name: "Admin" })).toHaveAttribute("href", "/admin");
});

it("shows monthly video usage in the sidebar for self-hosted accounts", async () => {
  await renderShellWithoutLiveNotice();

  const sidebar = screen.getByRole("complementary");
  expect(within(sidebar).getByText("13 min used")).toBeInTheDocument();
  expect(within(sidebar).getByText("video minutes used this month")).toBeInTheDocument();
});

it("shows the Editor destination in the app navigation", async () => {
  await renderShellWithoutLiveNotice();

  expect(await screen.findByRole("link", { name: "Editor" })).toHaveAttribute("href", "/editor");
});

it("sends a presence heartbeat while a signed-in user is using the app", async () => {
  await renderShellWithoutLiveNotice();

  await waitFor(() => {
    expect(fetch).toHaveBeenCalledWith(
      "/api/presence",
      expect.objectContaining({ method: "POST", cache: "no-store" }),
    );
  });
});

it("retries failed presence heartbeats without triggering the Next.js error overlay", async () => {
  const fetchMock = vi.mocked(fetch);
  fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
    String(input) === "/api/presence"
      ? Response.json({ error: "Unavailable" }, { status: 502 })
      : Response.json({}),
  );
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

  await renderShellWithoutLiveNotice();

  await waitFor(() => {
    expect(consoleWarn).toHaveBeenCalledWith(
      "User presence tracking is unavailable; retrying",
      expect.any(Error),
    );
  });
  expect(consoleError).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/presence",
    expect.objectContaining({ method: "POST", cache: "no-store" }),
  );
});

it("keeps the active presence session when the app page reloads", async () => {
  await renderShellWithoutLiveNotice();

  window.dispatchEvent(new Event("pagehide"));

  expect(fetch).not.toHaveBeenCalledWith(
    "/api/presence",
    expect.objectContaining({ method: "DELETE" }),
  );
});

it.each([
  ["self_host", "Free", "bg-red-500/10", "text-red-700"],
  ["free", "Free", "bg-red-500/10", "text-red-700"],
  ["pro", "Pro", "bg-emerald-500/10", "text-emerald-700"],
  ["scale", "Creator", "bg-blue-500/10", "text-blue-700"],
])("shows the %s plan in the profile menu with its plan color", async (plan, label, background, foreground) => {
  vi.spyOn(billingSummaryHook, "useBillingSummary").mockReturnValue([
    {
      ...mockBillingSummary,
      plan,
      subscription_status: "inactive",
      usage_count: 0,
      usage_limit: null,
      remaining: null,
      can_create_task: true,
      upgrade_required: false,
      reason: null,
    },
    vi.fn(),
  ]);
  await renderShellWithoutLiveNotice();
  fireEvent.keyDown((await screen.findAllByTestId("profile-menu-trigger"))[0], { key: "Enter" });

  const badge = await screen.findByLabelText(`Active plan: ${label}`);
  expect(badge).toHaveClass(background, foreground);
});

it("shows an admin-assigned plan badge on self-hosted installs", async () => {
  vi.spyOn(billingSummaryHook, "useBillingSummary").mockReturnValue([
    {
      ...mockBillingSummary,
      plan: "self_host",
      profile_plan: "scale",
      profile_subscription_provider: "admin",
      profile_subscription_status: "active",
      subscription_status: "inactive",
      usage_count: 0,
      usage_limit: null,
      remaining: null,
      can_create_task: true,
      upgrade_required: false,
      reason: null,
    },
    vi.fn(),
  ]);
  await renderShellWithoutLiveNotice();
  fireEvent.keyDown((await screen.findAllByTestId("profile-menu-trigger"))[0], { key: "Enter" });

  expect(await screen.findByLabelText("Active plan: Creator")).toHaveClass("bg-blue-500/10", "text-blue-700");
});

it("announces Live to signed-in users with a link and a dismiss option", async () => {
  render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });

  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("heading", { name: "Live recording is here" })).toBeInTheDocument();
  expect(dialog.querySelector(".lucide-radio")?.parentElement).toHaveClass("text-red-500");
  expect(dialog.querySelector(".relative.overflow-hidden")).toHaveClass("dark:from-[#292724]", "dark:via-[#211f1d]", "dark:to-[#302923]");
  expect(screen.getByText(/record public YouTube, Twitch, or Kick streams/i)).toBeInTheDocument();
  expect(within(dialog).getByText("Capture in intervals")).toBeInTheDocument();
  expect(within(dialog).getByRole("link", { name: "Go to Live" })).toHaveAttribute("href", "/live");
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(window.localStorage.getItem("supoclip:live-launch-shown:v1:user-1")).toBe("1");
});

it("shows the Live announcement again each time the user signs in", async () => {
  const { rerender } = render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  fireEvent.click(await screen.findByRole("button", { name: "Not now" }));

  mockAuthState.signedIn = false;
  rerender(<AppShell><p>Library</p></AppShell>);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(window.localStorage.getItem("supoclip:live-launch-shown:v1:user-1")).toBeNull();

  mockAuthState.signedIn = true;
  rerender(<AppShell><p>Library</p></AppShell>);
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
});

it("shows the Live announcement even when the user signs in on the Live page", async () => {
  mockNavigation.pathname = "/live";
  render(<AppShell><p>Live</p></AppShell>, { wrapper: TooltipProvider });

  expect(await screen.findByRole("dialog")).toBeInTheDocument();
});

it("does not reopen the Live announcement when a signed-in user visits the root page", async () => {
  const { rerender } = render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  fireEvent.click(await screen.findByRole("button", { name: "Not now" }));

  mockNavigation.pathname = "/";
  rerender(<AppShell><p>Home</p></AppShell>);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("does not show the Live announcement again after a page refresh in the same login session", async () => {
  const firstRender = render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
  firstRender.unmount();
  render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  await act(async () => {});
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("waits for auth hydration before deciding whether to show the Live announcement", async () => {
  mockAuthState.pending = true;
  mockAuthState.signedIn = false;
  const { rerender } = render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  mockAuthState.pending = false;
  mockAuthState.signedIn = true;
  rerender(<AppShell><p>Library</p></AppShell>);
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
});

it("keeps the Live announcement visible during Strict Mode effect replay", async () => {
  render(
    <StrictMode><AppShell><p>Library</p></AppShell></StrictMode>,
    { wrapper: TooltipProvider },
  );
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
});

it("uses warm neutrals for the dark-mode Live modal accents", async () => {
  render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  const dialog = await screen.findByRole("dialog");

  expect(dialog.querySelector(".absolute.-right-14")).toHaveClass("dark:bg-[#8b7964]/10");
  expect(dialog.querySelector(".inline-flex.items-center.gap-1\\.5.rounded-full")).toHaveClass("dark:bg-[#494238]/60", "dark:text-[#d0c4b3]");
  expect(dialog.querySelector("a[href='/live']")).toHaveClass("dark:bg-[#6b5d4c]", "dark:hover:bg-[#80705c]");
});

it("keeps account settings and sign out available from the profile menu", async () => {
  await renderShellWithoutLiveNotice();
  fireEvent.keyDown(screen.getAllByTestId("profile-menu-trigger")[0], { key: "Enter" });

  const menu = await screen.findByRole("menu");
  expect(within(menu).getByText("Ada")).toBeInTheDocument();
  expect(within(menu).getByText("ada@example.com")).toBeInTheDocument();
  expect(within(menu).getByRole("menuitem", { name: "Account & profile" })).toHaveAttribute("href", "/settings/account");
  expect(within(menu).getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
});

it("shows search in the desktop sidebar and the profile row at its bottom", async () => {
  await renderShellWithoutLiveNotice();

  const profileRow = screen.getByTestId("desktop-profile-row");
  expect(within(profileRow).getByText("Ada")).toBeInTheDocument();
  expect(within(profileRow).getByText("ada@example.com")).toBeInTheDocument();
  expect(within(profileRow).getByRole("button", { name: "Switch light/dark theme" })).toBeInTheDocument();
  expect(within(screen.getByRole("complementary")).getByRole("button", { name: "Search generations" })).toBeInTheDocument();
  expect(screen.getAllByTestId("profile-menu-trigger")).toHaveLength(2);
});

it("offers a shortcut to each workflow in the command palette", async () => {
  await openPalette();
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
  await openPalette();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Live" } });
  const live = await screen.findByRole("option", { name: /Live/ });
  expect(live).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
  expect(router.push).toHaveBeenCalledWith("/live");
});

it("leaves the shortcuts out when workflows are not enabled", async () => {
  workflowsEnabled = false;
  await openPalette();
  expect(await screen.findByRole("option", { name: /New generation/ })).toBeInTheDocument();
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("/api/tasks/workflows"))).toBe(true));
  await act(async () => {});
  expect(screen.queryByRole("option", { name: /New series/ })).not.toBeInTheDocument();
});

const presenceCalls = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === "/api/presence");

function mockPresence(...statuses: Array<number | "reject">) {
  let index = 0;
  vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
    if (String(input) !== "/api/presence") return Response.json({});
    const status = statuses[Math.min(index, statuses.length - 1)];
    index += 1;
    if (status === "reject") throw new TypeError("network down");
    return status === 200
      ? Response.json({ active: true })
      : Response.json({ error: status === 401 ? "Unauthorized" : "Unavailable" }, { status });
  });
}

function setVisibility(value: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
}

async function renderWithFakeTimers() {
  vi.useFakeTimers();
  const view = render(<AppShell><p>Library</p></AppShell>, { wrapper: TooltipProvider });
  await act(() => vi.advanceTimersByTimeAsync(0));
  return view;
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

afterEach(() => {
  vi.useRealTimers();
  setVisibility("visible");
});

it("stops the presence heartbeat after a 401", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
  mockPresence(401);
  await renderWithFakeTimers();
  expect(presenceCalls()).toHaveLength(1);

  await advance(120_000);

  expect(presenceCalls()).toHaveLength(1);
  expect(consoleWarn).not.toHaveBeenCalled();
  expect(consoleError).not.toHaveBeenCalled();
});

it("does not resume the heartbeat on visibility after a 401", async () => {
  mockPresence(401);
  await renderWithFakeTimers();
  expect(presenceCalls()).toHaveLength(1);

  setVisibility("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await advance(0);

  expect(presenceCalls()).toHaveLength(1);
});

it("backs off failed presence heartbeats up to 60 seconds", async () => {
  const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
  mockPresence(502);
  await renderWithFakeTimers();
  expect(presenceCalls()).toHaveLength(1);

  for (const [delay, expected] of [[20_000, 2], [40_000, 3], [60_000, 4], [60_000, 5]] as const) {
    await advance(delay - 1);
    expect(presenceCalls()).toHaveLength(expected - 1);
    await advance(1);
    expect(presenceCalls()).toHaveLength(expected);
  }
  expect(consoleWarn).toHaveBeenCalledTimes(1);
});

it("resets the heartbeat delay after a success", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mockPresence(502, 502, 200);
  await renderWithFakeTimers();
  await advance(20_000);
  await advance(40_000);
  expect(presenceCalls()).toHaveLength(3);

  await advance(9_999);
  expect(presenceCalls()).toHaveLength(3);
  await advance(1);
  expect(presenceCalls()).toHaveLength(4);
});

it("stops after a 401 that follows failures", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
  mockPresence(502, 401);
  await renderWithFakeTimers();
  await advance(20_000);
  expect(presenceCalls()).toHaveLength(2);

  await advance(120_000);

  expect(presenceCalls()).toHaveLength(2);
  expect(consoleWarn).toHaveBeenCalledTimes(1);
  expect(consoleError).not.toHaveBeenCalled();
});

it("backs off when the presence request rejects", async () => {
  const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
  mockPresence("reject");
  await renderWithFakeTimers();
  expect(presenceCalls()).toHaveLength(1);

  await advance(19_999);
  expect(presenceCalls()).toHaveLength(1);
  await advance(1);
  expect(presenceCalls()).toHaveLength(2);
  await advance(39_999);
  expect(presenceCalls()).toHaveLength(2);
  await advance(1);
  expect(presenceCalls()).toHaveLength(3);
  expect(consoleWarn).toHaveBeenCalledTimes(1);
});

it("stops the heartbeat on unmount", async () => {
  mockPresence(200);
  const { unmount } = await renderWithFakeTimers();
  expect(presenceCalls()).toHaveLength(1);

  unmount();
  await advance(120_000);

  expect(presenceCalls()).toHaveLength(1);
});

const hrefsOf = (name: string) =>
  within(screen.getByRole("navigation", { name })).getAllByRole("link").map((link) => link.getAttribute("href"));

it.each([
  ["the flag is off", () => Response.json(flagsBody(false))],
  ["the request fails", () => Response.json({ error: "boom" }, { status: 500 })],
  ["the request rejects", () => { throw new TypeError("network down"); }],
  ["the request has not resolved", () => new Promise<Response>(() => {})],
])("hides Gaming when flags are off, failing or loading (%s)", async (_label, respond) => {
  featureFlagsResponse = async () => respond();
  await renderShellWithoutLiveNotice();
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("/api/feature-flags"))).toBe(true));
  await act(async () => {});
  expect(screen.queryByRole("link", { name: "Gaming" })).not.toBeInTheDocument();
  expect(hrefsOf("Mobile navigation")).not.toContain("/gaming");
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  await screen.findByRole("option", { name: /New generation/ });
  expect(screen.queryByRole("option", { name: /Gaming/ })).toBeNull();
});

it("shows Gaming right below Live when the flag is on", async () => {
  featureFlagsResponse = async () => Response.json(flagsBody(true));
  await renderShellWithoutLiveNotice();
  await waitFor(() => expect(hrefsOf("Main navigation")).toContain("/gaming"));
  expect(hrefsOf("Main navigation")).toEqual(["/create", "/live", "/gaming", "/library", "/editor", "/settings/api-keys", "/settings"]);
  const mobile = hrefsOf("Mobile navigation");
  expect(mobile[mobile.indexOf("/live") + 1]).toBe("/gaming");
});

it("offers Gaming in the command palette only when the flag is on", async () => {
  featureFlagsResponse = async () => Response.json(flagsBody(true));
  await openPalette();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Gaming" } });
  await screen.findByRole("option", { name: /Gaming/ });
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
  expect(router.push).toHaveBeenCalledWith("/gaming");
});
