import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ push: vi.fn(), params: {} as Record<string, string> }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push }),
  useParams: () => navigation.params,
}));

vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1" } }, isPending: false }),
}));

vi.mock("@/components/app/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/feature-tour", () => ({
  FeatureTourHost: () => null,
}));

import LivePage from "./page";
import { LiveDashboard } from "./live-dashboard";

const session = {
  id: "session-1",
  source_url: "https://www.twitch.tv/example",
  source_type: "twitch",
  source_title: "Example stream",
  status: "recording",
  interval_seconds: 300,
  clips_per_interval: 2,
  clip_length: "auto",
  captured_seconds: 300,
  clip_count: 0,
  created_at: "2026-11-10T00:00:00Z",
  segments: [],
};

beforeEach(() => {
  navigation.params = {};
  navigation.push.mockReset();
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST" && url.endsWith("/stop")) {
      return Response.json({ ...session, status: "stopping" });
    }
    if (init?.method === "POST") return Response.json(session);
    if (url === "/api/live/sessions") return Response.json({ sessions: [session] });
    return Response.json(session);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("starts a live capture with the selected clip cadence", async () => {
  render(<LivePage />);
  fireEvent.change(screen.getByRole("textbox", { name: "Live stream link" }), {
    target: { value: "https://www.twitch.tv/example" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Clips per interval" }), {
    target: { value: "2" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Recording interval" }), {
    target: { value: "300" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Start" }));

  await waitFor(() => expect(fetch).toHaveBeenCalledWith(
    "/api/live/sessions",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        source_url: "https://www.twitch.tv/example",
        interval_seconds: 300,
        clips_per_interval: 2,
        clip_length: "auto",
      }),
    }),
  ));
  expect(navigation.push).toHaveBeenCalledWith("/live/session-1");
  expect(await screen.findByRole("heading", { name: "Your Lives" })).toBeInTheDocument();
});

it("shows a clear error when the live capture cannot start", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") {
      return Response.json({ detail: "This channel is not live right now." }, { status: 422 });
    }
    return Response.json({ sessions: [] });
  }));
  render(<LivePage />);
  fireEvent.change(screen.getByRole("textbox", { name: "Live stream link" }), {
    target: { value: "https://www.twitch.tv/offline" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  expect(await screen.findByText("This channel is not live right now.")).toBeInTheDocument();
});

it("shows the live history as links to each recording", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    sessions: [{ ...session, clip_count: 7 }],
  })));
  render(<LivePage />);

  expect(await screen.findByRole("link", { name: "View" })).toHaveAttribute("href", "/live/session-1");
  expect(screen.getByText("7")).toBeInTheDocument();
  expect(screen.getByText("Example stream")).toBeInTheDocument();
});

it("shows a selected Live and its generated clips on its detail route", async () => {
  navigation.params = { sessionId: "session-1" };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/live/sessions") {
      return Response.json({ sessions: [{ ...session, clip_count: 1 }] });
    }
    return Response.json({
      ...session,
      segments: [{
        id: "segment-1",
        segment_index: 0,
        duration_seconds: 300,
        status: "completed",
        task: {
          id: "task-1",
          status: "completed",
          clips: [{
            id: "clip-1",
            hook_title: "A great live moment",
            text: "A great moment",
            duration: 30,
            virality_score: 91,
          }],
        },
      }],
    });
  }));
  render(<LiveDashboard />);

  expect(await screen.findByText("A great live moment")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to your Lives" })).toHaveAttribute("href", "/live");
  expect(screen.getAllByRole("heading", { name: "Your Lives" })).toHaveLength(1);
});
