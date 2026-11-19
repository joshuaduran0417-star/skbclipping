import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import deLive from "../../../messages/de/live.json";
import enLive from "../../../messages/en/live.json";
import esLive from "../../../messages/es/live.json";
import esHome from "../../../messages/es/home.json";
import idLive from "../../../messages/id/live.json";
import ptLive from "../../../messages/pt/live.json";
import zhLive from "../../../messages/zh/live.json";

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
  game_title: null,
  status: "recording",
  interval_seconds: 300,
  clips_per_interval: 2,
  clip_length: "auto",
  output_format: "vertical",
  captured_seconds: 300,
  clip_count: 0,
  created_at: "2026-11-10T00:00:00Z",
  segments: [],
};

beforeEach(() => {
  navigation.params = {};
  navigation.push.mockReset();
  session.output_format = "vertical";
  session.game_title = null;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/caption-templates") {
      return Response.json({ templates: [
        { id: "default", name: "Default", font_color: "#FFFFFF", highlight_color: "#FFE000", position_y: 0.8 },
        { id: "hormozi", name: "Hormozi", font_color: "#FFFFFF", highlight_color: "#00FF66", uppercase: true, word_box: true, word_box_color: "#00BF49", position_y: 0.74 },
      ] });
    }
    if (init?.method === "POST" && url.endsWith("/stop")) {
      return Response.json({ ...session, status: "stopping" });
    }
    if (init?.method === "POST") return Response.json(session);
    if (url === "/api/live/sessions") return Response.json({ sessions: [] });
    return Response.json(session);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("has a stop label for every supported language", () => {
  for (const messages of [deLive, enLive, esLive, idLive, ptLive, zhLive]) {
    expect(messages.stop).toBeTruthy();
    expect(messages.stoppingHint).toBeTruthy();
    expect(messages.sessionErrorTitle).toBeTruthy();
    expect(messages.styleOptions).toBeTruthy();
    expect(messages.settingsMenuLabel).toBeTruthy();
    expect(messages.captionStyleLabel).toBeTruthy();
    expect(messages.subtitleLanguageLabel).toBeTruthy();
    expect(messages.subtitleLanguageHint).toBeTruthy();
    expect(messages.subtitleLanguages.auto).toBeTruthy();
    expect(messages.hookStyleLabel).toBeTruthy();
    expect(messages.hookStyles.boxed).toBeTruthy();
    expect(messages.clipLengthChoices.long).toBeTruthy();
  }
});

it("keeps the information icon beside the style settings control", async () => {
  render(<LivePage />);
  const settings = await screen.findByRole("button", { name: "Live settings" });
  const info = screen.getByRole("button", { name: "About Live capture" });

  expect(settings.parentElement).toBe(info.parentElement);
  expect(settings.parentElement).toHaveClass("flex", "w-full", "min-w-0", "items-center", "gap-2");
  expect(settings).toHaveClass("min-w-0", "flex-1");
  expect(info).toHaveClass("ml-auto", "shrink-0");
});

it("starts a live capture with the selected clip cadence", async () => {
  render(<LivePage />);
  fireEvent.change(screen.getByRole("textbox", { name: "Live stream link" }), {
    target: { value: "https://www.twitch.tv/example" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Live settings" }));
  fireEvent.click(screen.getByRole("tab", { name: /^Recording interval/ }));
  fireEvent.click(screen.getByRole("radio", { name: "Up to 3 clips" }));
  fireEvent.click(screen.getByRole("radio", { name: "10 minutes" }));
  const startButton = screen.getByRole("button", { name: "Start" });
  expect(startButton).toHaveClass("h-12", "w-full", "bg-red-600", "px-5", "lg:w-auto");
  expect(startButton.parentElement).toHaveClass(
    "grid",
    "grid-cols-1",
    "items-stretch",
    "gap-3",
    "lg:grid-cols-[minmax(0,1fr)_auto]",
    "lg:items-center",
  );
  fireEvent.click(startButton);

  await waitFor(() => expect(fetch).toHaveBeenCalledWith(
    "/api/live/sessions",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        source_url: "https://www.twitch.tv/example",
        interval_seconds: 600,
        clips_per_interval: 3,
        clip_length: "auto",
        output_format: "vertical",
        caption_template: "default",
        subtitle_language: "auto",
        hook_style: "clean",
      }),
    }),
  ));
  expect(navigation.push).toHaveBeenCalledWith("/live/session-1");
  expect(await screen.findByRole("heading", { name: "Your Lives" })).toBeInTheDocument();
});

it("sends selected caption and hook styles when starting a live capture", async () => {
  render(<LivePage />);
  fireEvent.change(screen.getByRole("textbox", { name: "Live stream link" }), {
    target: { value: "https://www.twitch.tv/example" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Live settings" }));
  fireEvent.click(screen.getByRole("tab", { name: /^Subtitle style/ }));
  await screen.findByRole("radio", { name: /Hormozi/ });
  fireEvent.click(screen.getByRole("radio", { name: /Hormozi/ }));
  fireEvent.click(screen.getByRole("tab", { name: /^Hook title style/ }));
  fireEvent.click(screen.getByRole("radio", { name: "Boxed" }));
  fireEvent.click(screen.getByRole("button", { name: "Start" }));

  await waitFor(() => {
    const request = vi.mocked(fetch).mock.calls.find(
      ([input, init]) => String(input) === "/api/live/sessions" && init?.method === "POST",
    );
    expect(request).toBeDefined();
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({
      caption_template: "hormozi",
      hook_style: "boxed",
    });
  });
});

it("selects a subtitle language in the subtitles category and sends it to Live", async () => {
  render(<LivePage />);
  fireEvent.click(await screen.findByRole("button", { name: "Live settings" }));
  fireEvent.click(screen.getByRole("tab", { name: /^Subtitle style/ }));
  const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  try {
    fireEvent.click(screen.getByRole("combobox", { name: "Subtitle language" }));
    fireEvent.click(await screen.findByRole("option", { name: "Español" }));
  } finally {
    if (scrollIntoViewDescriptor) {
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollIntoViewDescriptor);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  }
  fireEvent.change(screen.getByRole("textbox", { name: "Live stream link" }), {
    target: { value: "https://www.twitch.tv/example" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Start" }));

  await waitFor(() => {
    const request = vi.mocked(fetch).mock.calls.find(
      ([input, init]) => String(input) === "/api/live/sessions" && init?.method === "POST",
    );
    expect(request).toBeDefined();
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({
      subtitle_language: "es",
    });
  });
});

it("previews and sends the selected framing format in Live", async () => {
  render(<LivePage />);
  fireEvent.click(await screen.findByRole("button", { name: "Live settings" }));
  fireEvent.click(screen.getByRole("tab", { name: /^Framing/ }));
  fireEvent.click(screen.getByRole("radio", { name: /^Split-screen/ }));

  const preview = screen.getByTestId("framing-preview");
  expect(preview).toHaveAttribute("data-framing", "vertical_split");
  expect(preview).toHaveAttribute("aria-label", "Live preview: Split-screen");

  fireEvent.change(screen.getByRole("textbox", { name: "Live stream link" }), {
    target: { value: "https://www.twitch.tv/example" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Start" }));

  await waitFor(() => {
    const request = vi.mocked(fetch).mock.calls.find(
      ([input, init]) => String(input) === "/api/live/sessions" && init?.method === "POST",
    );
    expect(request).toBeDefined();
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({
      output_format: "vertical_split",
    });
  });
});

it("offers exactly the five framing modes in Live", async () => {
  render(<LivePage />);
  fireEvent.click(await screen.findByRole("button", { name: "Live settings" }));
  fireEvent.click(screen.getByRole("tab", { name: /^Framing/ }));

  const radios = within(screen.getByRole("radiogroup", { name: "Framing" })).getAllByRole("radio");
  expect(radios).toHaveLength(5);
  ["Auto 9:16", "Full frame 9:16", "Speaker pan", "Split-screen", "Original"].forEach((label, index) => {
    expect(radios[index].textContent?.startsWith(label)).toBe(true);
  });
  expect(screen.queryByRole("radio", { name: /Gaming/ })).toBeNull();
});

it("shows a legacy gaming session as Auto 9:16", async () => {
  renderDetail({ ...session, output_format: "gaming", game_title: "Apex Legends" });

  expect(await screen.findByText("Encuadre: Auto 9:16")).toBeInTheDocument();
  expect(screen.queryByText(/Apex Legends/)).toBeNull();
});

it.each([
  ["vertical", "Auto 9:16"],
  ["vertical_fit", "Imagen completa 9:16"],
  ["vertical_pan", "Paneo del hablante"],
  ["vertical_split", "Pantalla dividida"],
  ["original", "Original"],
])("shows a saved %s session as %s", async (format, label) => {
  renderDetail({ ...session, output_format: format });

  expect(await screen.findByText("Encuadre: " + label)).toBeInTheDocument();
});

it("previews the selected hook title and subtitle styles in Live settings", async () => {
  render(<LivePage />);
  fireEvent.click(await screen.findByRole("button", { name: "Live settings" }));
  fireEvent.click(screen.getByRole("tab", { name: /^Subtitle style/ }));
  const preview = document.querySelector("[data-caption-preview]");
  expect(preview).toHaveAttribute("data-caption-template", "default");
  expect(preview?.querySelector("[data-hook-style]")).toHaveAttribute("data-hook-style", "clean");

  fireEvent.click(screen.getByRole("radio", { name: "Hormozi" }));
  expect(preview).toHaveAttribute("data-caption-template", "hormozi");
  expect(preview?.querySelector("[data-caption-sample]")).toHaveStyle({ textTransform: "uppercase" });

  fireEvent.click(screen.getByRole("tab", { name: /^Hook title style/ }));
  fireEvent.click(screen.getByRole("radio", { name: "Outlined" }));
  expect(preview?.querySelector("[data-hook-style]")).toHaveAttribute("data-hook-style", "outlined");
  expect(preview?.querySelector("[data-hook-style]")).toHaveStyle({ WebkitTextStroke: "0.7px #FACC15" });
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

  const viewLinks = await screen.findAllByRole("link", { name: "View" });
  expect(viewLinks.some((link) => link.getAttribute("href") === "/live/session-1")).toBe(true);
  expect(screen.getAllByText("7")).toHaveLength(2);
  expect(screen.getAllByText("Example stream")).toHaveLength(2);
});

it("renders live history in a narrow-screen card layout", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    sessions: [{ ...session, clip_count: 7 }],
  })));
  render(<LivePage />);

  const mobileHistory = await screen.findByRole("list", { name: "Your Lives" });
  expect(mobileHistory).toHaveClass("md:hidden");
  expect(mobileHistory).toHaveTextContent("Example stream");
  expect(mobileHistory).toHaveTextContent("7");
  expect(mobileHistory.querySelector("a")).toHaveAttribute("href", "/live/session-1");
  expect(document.querySelector("table")).not.toHaveClass("min-w-[640px]");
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
  render(
    <NextIntlClientProvider locale="es" messages={{ live: esLive, home: esHome }}>
      <LiveDashboard />
    </NextIntlClientProvider>,
  );

  expect(await screen.findByText("A great live moment")).toBeInTheDocument();
  expect(screen.getByTitle("Vista del Live")).toHaveAttribute(
    "src",
    "https://player.twitch.tv/?channel=example&parent=localhost&autoplay=false&muted=true",
  );
  expect(screen.getByRole("button", { name: "Detener" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Volver a tus Lives" })).toHaveAttribute("href", "/live");
  expect(screen.getAllByRole("heading", { name: "Tus Lives" })).toHaveLength(1);
});

it("shows failed interval processing and links to the task for retry", async () => {
  navigation.params = { sessionId: "session-1" };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === "/api/live/sessions") {
      return Response.json({ sessions: [] });
    }
    return Response.json({
      ...session,
      status: "completed",
      segments: [{
        id: "segment-1",
        segment_index: 0,
        duration_seconds: 300,
        status: "error",
        error_message: "The worker could not process this interval.",
        task: {
          id: "task-1",
          status: "error",
          clips: [],
        },
      }],
    });
  }));
  render(
    <NextIntlClientProvider locale="es" messages={{ live: esLive, home: esHome }}>
      <LiveDashboard sessionId="session-1" />
    </NextIntlClientProvider>,
  );

  expect(await screen.findByText(/The worker could not process this interval/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Revisar" })).toHaveAttribute("href", "/tasks/task-1");
});

it("shows when recording started and updates elapsed time in real time", async () => {
  vi.useFakeTimers();
  const startedAt = new Date("2026-11-11T11:00:00.000Z");
  vi.setSystemTime(new Date(startedAt.getTime() + 65_000));
  navigation.params = { sessionId: "session-1" };
  const recording = { ...session, started_at: startedAt.toISOString(), captured_seconds: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === "/api/live/sessions") {
      return Response.json({ sessions: [recording] });
    }
    return Response.json(recording);
  }));
  render(
    <NextIntlClientProvider locale="es" messages={{ live: esLive, home: esHome }}>
      <LiveDashboard />
    </NextIntlClientProvider>,
  );

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  const formattedStart = new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(startedAt);
  expect(screen.getByText(`La grabación empezó: ${formattedStart}`)).toBeInTheDocument();
  expect(screen.getByTestId("live-player-timer")).toHaveTextContent("00:01:05");

  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.getByTestId("live-player-timer")).toHaveTextContent("00:01:06");
  expect(screen.getByText("00:01:06", { selector: ".text-2xl" })).toBeInTheDocument();
});

const STARTED_AT = new Date("2026-11-11T11:00:00.000Z");

function renderDetail(detail: Record<string, unknown>) {
  navigation.params = { sessionId: "session-1" };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === "/api/live/sessions") {
      return Response.json({ sessions: [detail] });
    }
    return Response.json(detail);
  }));
  render(
    <NextIntlClientProvider locale="es" messages={{ live: esLive, home: esHome }}>
      <LiveDashboard sessionId="session-1" />
    </NextIntlClientProvider>,
  );
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

it("freezes the recorded time while a live is stopping", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(STARTED_AT.getTime() + 101 * 3600 * 1000));
  renderDetail({ ...session, status: "stopping", started_at: STARTED_AT.toISOString(), ended_at: null, captured_seconds: 1800 });
  await flush();

  expect(screen.getByTestId("live-player-timer")).toHaveTextContent("00:30:00");
  expect(screen.getByText("00:30:00", { selector: ".text-2xl" })).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(5000);
  });
  expect(screen.getByTestId("live-player-timer")).toHaveTextContent("00:30:00");
  expect(screen.getByText("00:30:00", { selector: ".text-2xl" })).toBeInTheDocument();
});

it("uses ended_at for a stopping live when present", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(STARTED_AT.getTime() + 101 * 3600 * 1000));
  renderDetail({
    ...session,
    status: "stopping",
    started_at: STARTED_AT.toISOString(),
    ended_at: new Date(STARTED_AT.getTime() + 3600 * 1000).toISOString(),
    captured_seconds: 1800,
  });
  await flush();

  expect(screen.getByTestId("live-player-timer")).toHaveTextContent("01:00:00");
  expect(screen.getByText("01:00:00", { selector: ".text-2xl" })).toBeInTheDocument();
});

it("shows a disabled stopping state with an explanation", async () => {
  renderDetail({ ...session, status: "stopping", started_at: STARTED_AT.toISOString(), ended_at: null });

  const button = await screen.findByRole("button", { name: "Deteniendo…" });
  expect(button).toBeDisabled();
  expect(screen.getByTestId("live-stopping-hint")).toHaveTextContent(esLive.stoppingHint);
});

it("shows the session error message when a live closes with an error", async () => {
  const message = "The live capture stopped unexpectedly and was closed automatically.";
  renderDetail({ ...session, status: "error", started_at: STARTED_AT.toISOString(), error_message: message });

  const alert = await screen.findByTestId("live-session-error");
  expect(alert).toHaveTextContent(esLive.sessionErrorTitle);
  expect(alert).toHaveTextContent(message);
  expect(screen.queryByRole("button", { name: "Detener" })).toBeNull();
});
