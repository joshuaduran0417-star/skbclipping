import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import type { GenerationSummary } from "@/lib/generations";
import EditorPage from "./page";

const authState = vi.hoisted(() => ({ userId: "user-1" as string | null }));

vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: authState.userId ? { user: { id: authState.userId } } : null, isPending: false }),
}));

vi.mock("@/components/feature-tour", () => ({
  FeatureTourHost: () => null,
}));

vi.mock("@/lib/generations", () => ({
  fetchGenerations: vi.fn(),
}));

import { fetchGenerations } from "@/lib/generations";

const generations: GenerationSummary[] = [
  {
    id: "finished-task",
    user_id: "user-1",
    source_id: "source-1",
    source_title: "Finished video",
    source_type: "youtube",
    status: "completed",
    clips_count: 2,
    created_at: "2026-11-12T00:00:00Z",
    updated_at: "2026-11-12T00:00:00Z",
  },
  {
    id: "failed-task",
    user_id: "user-1",
    source_id: "source-2",
    source_title: "Failed video",
    source_type: "youtube",
    status: "error",
    clips_count: 0,
    created_at: "2026-11-12T00:00:00Z",
    updated_at: "2026-11-12T00:00:00Z",
  },
];

beforeEach(() => {
  authState.userId = "user-1";
  vi.mocked(fetchGenerations).mockResolvedValue(generations);
});

it("offers the editor only for completed generations that have clips", async () => {
  render(<EditorPage />);

  expect(await screen.findByRole("link", { name: "Open editor" })).toHaveAttribute(
    "href",
    "/tasks/finished-task/edit",
  );
  expect(screen.getByText("Finished video")).toBeInTheDocument();
  expect(screen.queryByText("Failed video")).not.toBeInTheDocument();
});

function makeGeneration(overrides: Partial<GenerationSummary>): GenerationSummary {
  return { ...generations[0], ...overrides };
}

it("shows the empty state with a library link and no editor link for no or non-editable generations (B1)", async () => {
  vi.mocked(fetchGenerations).mockResolvedValue([]);
  const first = render(<EditorPage />);
  expect(await screen.findByText("No clips are ready yet")).toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: /Go to library/ }).some((l) => l.getAttribute("href") === "/library")).toBe(true);
  expect(screen.queryByRole("link", { name: "Open editor" })).not.toBeInTheDocument();
  first.unmount();

  vi.mocked(fetchGenerations).mockResolvedValue([generations[1]]);
  render(<EditorPage />);
  expect(await screen.findByText("No clips are ready yet")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Open editor" })).not.toBeInTheDocument();
});

it("shows the error and retries fetching generations (B2)", async () => {
  vi.mocked(fetchGenerations).mockReset();
  vi.mocked(fetchGenerations)
    .mockRejectedValueOnce(new Error("Failed to fetch tasks: 500"))
    .mockResolvedValueOnce(generations);
  render(<EditorPage />);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Failed to fetch tasks: 500");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByRole("link", { name: "Open editor" })).toBeInTheDocument();
  expect(fetchGenerations).toHaveBeenCalledTimes(2);
});

it("does not fetch and offers sign in without a session (B3)", async () => {
  authState.userId = null;
  vi.mocked(fetchGenerations).mockClear();
  render(<EditorPage />);

  expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");
  expect(fetchGenerations).not.toHaveBeenCalled();
});

it("falls back to the untitled label for null or empty titles (B4)", async () => {
  vi.mocked(fetchGenerations).mockResolvedValue([
    makeGeneration({ id: "t-null", source_title: null as unknown as string }),
    makeGeneration({ id: "t-empty", source_title: "" }),
  ]);
  render(<EditorPage />);

  expect(await screen.findAllByText("Untitled generation")).toHaveLength(2);
});

it("renders the data-tour anchor with items and when empty (B5)", async () => {
  const first = render(<EditorPage />);
  await screen.findByRole("link", { name: "Open editor" });
  expect(first.container.querySelector('[data-tour="editor-hub-list"]')).not.toBeNull();
  first.unmount();

  vi.mocked(fetchGenerations).mockResolvedValue([]);
  const second = render(<EditorPage />);
  await screen.findByText("No clips are ready yet");
  expect(second.container.querySelector('[data-tour="editor-hub-list"]')).not.toBeNull();
});

it("pluralizes the clip count (B6)", async () => {
  vi.mocked(fetchGenerations).mockResolvedValue([
    makeGeneration({ id: "one", source_title: "One clip video", clips_count: 1 }),
    makeGeneration({ id: "three", source_title: "Three clip video", clips_count: 3 }),
  ]);
  render(<EditorPage />);

  expect(await screen.findByText(/^1 clip ·/)).toBeInTheDocument();
  expect(screen.getByText(/^3 clips ·/)).toBeInTheDocument();
  expect(screen.queryByText(/1 clips/)).not.toBeInTheDocument();
});
