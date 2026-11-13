import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import ListPage from "./page";

const authState = vi.hoisted(() => ({
  user: { id: "user-1", is_admin: false } as { id: string; is_admin: boolean },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: authState.user }, isPending: false }),
}));

const tasks = [
  {
    id: "old-cut",
    user_id: "user-1",
    source_id: "source-old",
    source_title: "Podcast",
    source_type: "youtube",
    source_url: "https://youtu.be/dQw4w9WgXcQ",
    status: "completed",
    clips_count: 3,
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
  },
  {
    id: "standup",
    user_id: "user-1",
    source_id: "source-standup",
    source_title: "Weekly standup",
    source_type: "youtube",
    source_url: "https://www.youtube.com/watch?v=abcdefghijk",
    status: "completed",
    clips_count: 1,
    created_at: "2026-10-03T00:00:00Z",
    updated_at: "2026-10-03T00:00:00Z",
  },
  {
    id: "new-cut",
    user_id: "user-1",
    source_id: "source-new",
    source_title: "Podcast (recut)",
    source_type: "youtube",
    source_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    status: "completed",
    clips_count: 4,
    created_at: "2026-10-04T00:00:00Z",
    updated_at: "2026-10-04T00:00:00Z",
  },
];

const failedTask = {
  id: "failed-cut",
  user_id: "user-1",
  source_id: "source-failed",
  source_title: "Failed interview",
  source_type: "youtube",
  source_url: "https://www.youtube.com/watch?v=abcdefghijk",
  status: "error",
  clips_count: 0,
  created_at: "2026-10-05T00:00:00Z",
  updated_at: "2026-10-05T00:00:00Z",
};
const cancelledTask = {
  ...failedTask,
  id: "cancelled-cut",
  source_id: "source-cancelled",
  source_title: "Cancelled interview",
  status: "cancelled",
};

beforeEach(() => {
  authState.user = { id: "user-1", is_admin: false };
  window.history.replaceState({}, "", "/library");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ tasks })));
});

it("groups repeat runs of the same original video", async () => {
  render(<ListPage />);

  expect(await screen.findByRole("link", { name: /Podcast \(recut\)/ })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { level: 2, name: "Podcast (recut)" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: "By video" }));

  const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
  expect(headings).toEqual(["Podcast", "Weekly standup"]);
  expect(screen.queryByText("2 generations")).not.toBeInTheDocument();

  const links = screen.getAllByRole("link")
    .map((link) => link.getAttribute("href"))
    .filter((href) => href?.startsWith("/tasks/"));
  expect(links).toEqual(["/tasks/new-cut", "/tasks/old-cut", "/tasks/standup"]);
});

it("offers confirmed deletion of failed generations", async () => {
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockResolvedValueOnce(Response.json({ tasks: [...tasks, failedTask, cancelledTask] }));
  render(<ListPage />, { wrapper: TooltipProvider });

  fireEvent.click(await screen.findByRole("button", { name: "Delete failed" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByRole("heading", { name: "Delete 1 generation?" })).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalledWith("/api/tasks/failed-cut", expect.anything());

  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/tasks/failed-cut", { method: "DELETE" });
  });
  expect(fetchMock).not.toHaveBeenCalledWith("/api/tasks/cancelled-cut", expect.anything());
});

it("lets admins inspect the complete read-only library for a selected user", async () => {
  authState.user = { id: "admin-1", is_admin: true };
  window.history.replaceState({}, "", "/library?user=user-2");
  const fetchMock = vi.mocked(globalThis.fetch);
  fetchMock.mockResolvedValueOnce(Response.json({
    user: { id: "user-2", email: "person@example.com", name: "Person" },
    tasks: [tasks[0]],
    total: 1,
  }));
  render(<ListPage />);

  expect(await screen.findByRole("heading", { name: "Person's library" })).toBeInTheDocument();
  expect(screen.getByText("Read-only admin view of Person's library (person@example.com).")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to user in Admin" })).toHaveAttribute("href", "/admin?user=user-2");
  expect(screen.getByRole("link", { name: /Podcast/ })).toHaveAttribute("href", "/tasks/old-cut?user=user-2");
  expect(fetchMock).toHaveBeenCalledWith("/api/admin/users/user-2/library", { cache: "no-store" });
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "New" })).not.toBeInTheDocument();
});

it("does not fetch another user's library for non-admins", async () => {
  window.history.replaceState({}, "", "/library?user=user-2");
  const fetchMock = vi.mocked(globalThis.fetch);

  render(<ListPage />);

  expect(await screen.findByText("Only administrators can view another user's library.")).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});
