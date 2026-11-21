import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import shellMessages from "../../../messages/en/shell.json";

const state = vi.hoisted(() => ({
  anonymous: false,
  sessionThrows: false,
  getServerSession: vi.fn(),
  fetchBackend: vi.fn(),
  push: vi.fn(),
  apiFetch: vi.fn(),
  gamingTranslations: (key: string) => `shell.gaming.${key}`,
}));
let pointerCaptureDescriptor: PropertyDescriptor | undefined;
let canvasContextDescriptor: PropertyDescriptor | undefined;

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
  useRouter: () => ({ push: state.push }),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => state.gamingTranslations,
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
  pointerCaptureDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "setPointerCapture",
  );
  canvasContextDescriptor = Object.getOwnPropertyDescriptor(
    HTMLCanvasElement.prototype,
    "getContext",
  );
  state.anonymous = false;
  state.sessionThrows = false;
  state.getServerSession.mockClear();
  state.fetchBackend.mockReset();
  state.push.mockReset();
  state.apiFetch.mockReset();
  state.fetchBackend.mockResolvedValue(Response.json({ platform: "web", flags: { gaming: true } }));
  state.apiFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/tasks/") {
      return Response.json({
        tasks: [
          {
            id: "task-1",
            source_url: "upload://owned.mp4",
            source_title: "Gameplay capture",
            source_type: "video_url",
            status: "completed",
            clips_count: 0,
            created_at: "2026-11-19T12:00:00Z",
            updated_at: "2026-11-19T12:00:00Z",
          },
        ],
      });
    }
    if (url === "/api/gaming/projects" && !init?.method) {
      return Response.json({ projects: [] });
    }
    if (url === "/api/gaming/projects" && init?.method === "POST") {
      return Response.json(
        { id: "project-1", task_id: "task-1", live_session_id: null, config: {} },
        { status: 201 },
      );
    }
    if (url === "/api/gaming/projects/project-1" && init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      return Response.json({
        id: "project-1",
        task_id: "task-1",
        live_session_id: null,
        config: body.config,
      });
    }
    if (url === "/api/gaming/projects/project-1/detect" && init?.method === "POST") {
      return Response.json({
        id: "project-1",
        task_id: "task-1",
        live_session_id: null,
        config: {},
        status: "detected",
        detection: {
          camera: {
            status: "suggested",
            rect: { x: 0.1, y: 0.08, width: 0.3, height: 0.28 },
            confidence: 0.91,
          },
          gameplay: { status: "manual", rect: null },
          review_required: true,
        },
      });
    }
    if (url === "/api/tasks/create") return Response.json({ task_id: "task-export" });
    return Response.json({ detail: "Not found" }, { status: 404 });
  });
  vi.stubGlobal("fetch", state.apiFetch);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 1920,
    bottom: 1080,
    width: 1920,
    height: 1080,
    toJSON: () => ({}),
  } as DOMRect);
  Object.defineProperty(HTMLElement.prototype, "setPointerCapture", {
    configurable: true,
    value: vi.fn(),
  });
  const canvasContext = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    filter: "none",
    fillStyle: "",
  } as unknown as CanvasRenderingContext2D;
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: vi.fn(() => canvasContext),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (pointerCaptureDescriptor) {
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", pointerCaptureDescriptor);
  } else {
    delete (HTMLElement.prototype as { setPointerCapture?: unknown }).setPointerCapture;
  }
  if (canvasContextDescriptor) {
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", canvasContextDescriptor);
  } else {
    delete (HTMLCanvasElement.prototype as { getContext?: unknown }).getContext;
  }
});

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

it("B6: with the flag on, shows the existing Gaming workspace and owned upload selector", async () => {
  render(await GamingLayout({ children: await GamingPage() }));
  expect(state.fetchBackend).toHaveBeenCalledWith(
    "/feature-flags",
    expect.objectContaining({ method: "GET", userId: "user-1", cache: "no-store" }),
  );
  const shell = screen.getByTestId("shell");
  expect(shell).toContainElement(
    screen.getByRole("heading", { level: 1, name: "shell.gaming.title" }),
  );
  await waitFor(() => expect(screen.getByRole("option", { name: /Gameplay capture/ })).toBeInTheDocument());
  expect(screen.getByLabelText("shell.gaming.source")).toBeInTheDocument();
});

it("offers an AI facecam suggestion but leaves gameplay selection manual", async () => {
  const { container } = render(await GamingLayout({ children: await GamingPage() }));
  await waitFor(() => expect(screen.getByRole("option", { name: /Gameplay capture/ })).toBeInTheDocument());
  fireEvent.change(screen.getByLabelText("shell.gaming.source"), { target: { value: "task-1" } });

  fireEvent.click(await screen.findByRole("button", { name: "shell.gaming.detectRegions" }));

  expect(await screen.findByText("shell.gaming.cameraSuggestionReady")).toBeInTheDocument();
  expect(screen.getByText("shell.gaming.cameraSuggestionLabel")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "shell.gaming.applyCameraSuggestion" }));
  expect(screen.getByRole("button", { name: "shell.gaming.selectGameplay" })).toBeInTheDocument();
  expect(state.apiFetch).toHaveBeenCalledWith(
    "/api/gaming/projects/project-1/detect",
    expect.objectContaining({ method: "POST" }),
  );
  expect(container.querySelector(".border-dashed.border-violet-300")).not.toBeInTheDocument();
});

it("saves a drawn layout and starts MP4 generation from the selected upload", async () => {
  const { container } = render(await GamingLayout({ children: await GamingPage() }));
  await waitFor(() => expect(screen.getByRole("option", { name: /Gameplay capture/ })).toBeInTheDocument());
  fireEvent.change(screen.getByLabelText("shell.gaming.source"), { target: { value: "task-1" } });
  await screen.findByRole("button", { name: "shell.gaming.selectCamera" });

  const video = container.querySelector("video");
  expect(video).not.toBeNull();
  Object.defineProperty(video, "videoWidth", { configurable: true, value: 1920 });
  Object.defineProperty(video, "videoHeight", { configurable: true, value: 1080 });
  Object.defineProperty(video, "duration", { configurable: true, value: 120 });
  Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 0 });
  fireEvent.loadedMetadata(video!);
  const timeline = screen.getByLabelText("shell.gaming.timeline");
  fireEvent.change(timeline, { target: { value: "30" } });
  expect(video!.currentTime).toBe(30);

  const regionLock = screen.getByRole("checkbox", { name: "shell.gaming.lockRegions" });
  fireEvent.click(regionLock);
  expect(screen.getByRole("button", { name: "shell.gaming.selectCamera" })).toBeDisabled();
  fireEvent.click(regionLock);
  expect(screen.getByRole("button", { name: "shell.gaming.selectCamera" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("shell.gaming.gameplayFraming"), {
    target: { value: "center" },
  });
  fireEvent.change(screen.getByLabelText("shell.gaming.hudProtection"), {
    target: { value: "0.1" },
  });

  const sourceFrame = video!.parentElement!;
  const drawRegion = (buttonName: string, start: [number, number], end: [number, number]) => {
    fireEvent.click(screen.getByRole("button", { name: buttonName }));
    fireEvent.pointerDown(sourceFrame, { clientX: start[0], clientY: start[1], pointerId: 1 });
    fireEvent.pointerMove(sourceFrame, { clientX: end[0], clientY: end[1], pointerId: 1 });
    fireEvent.pointerUp(sourceFrame, { clientX: end[0], clientY: end[1], pointerId: 1 });
  };
  drawRegion("shell.gaming.selectCamera", [100, 100], [700, 500]);
  drawRegion("shell.gaming.selectGameplay", [80, 400], [1840, 1040]);

  await waitFor(() => expect(container.querySelector("canvas")).not.toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "shell.gaming.saveLayout" }));
  await waitFor(() =>
    expect(state.apiFetch).toHaveBeenCalledWith(
      "/api/gaming/projects/project-1",
      expect.objectContaining({ method: "PATCH" }),
    ),
  );
  const savedLayoutCall = state.apiFetch.mock.calls.find(
    ([url, init]) => url === "/api/gaming/projects/project-1" && init?.method === "PATCH",
  );
  expect(JSON.parse(String(savedLayoutCall?.[1]?.body)).config).toMatchObject({
    gameplay_mode: "center",
    hud_margin: 0.1,
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "shell.gaming.exportMp4" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "shell.gaming.exportMp4" }));

  await waitFor(() => expect(state.push).toHaveBeenCalledWith("/tasks/task-export"));
  const generationCall = state.apiFetch.mock.calls.find(
    ([url]) => url === "/api/tasks/create",
  );
  expect(JSON.parse(String(generationCall?.[1]?.body))).toMatchObject({
    source: { url: "upload://owned.mp4", title: "Gameplay capture" },
    gaming_project_id: "project-1",
    output_format: "vertical",
  });
});
