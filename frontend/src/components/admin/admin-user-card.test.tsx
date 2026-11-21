import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as billingSummary from "@/hooks/use-billing-summary";
import { AdminUserCard } from "./admin-user-card";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
const mockPresence = vi.hoisted(() => ({
  value: null as { activeSince: string; lastSeenAt: string } | null,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/admin/admin-presence-provider", () => ({
  useAdminUserPresence: () => mockPresence.value,
}));
vi.mock("@/components/admin/admin-user-toggle", () => ({
  AdminUserToggle: () => <button type="button">Make admin</button>,
}));
vi.mock("@/components/admin/legacy-hd-toggle", () => ({
  LegacyHdToggle: () => <button type="button">Keep 1080p</button>,
}));
vi.mock("@/components/admin/admin-delete-user-button", () => ({
  AdminDeleteUserButton: () => <button type="button">Delete account</button>,
}));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: { count?: number; email?: string; minutes?: number; duration?: string }) => {
    const messages: Record<string, string> = {
      "columns.user": "User",
      "columns.plan": "Plan",
      "columns.tasks": "Tasks",
      "columns.action": "Action",
      "users.selectPlan": "Select a plan",
      "users.planInterval": "Plan duration",
      "users.freePlan": "Free",
      "users.proPlan": "Pro",
      "users.creatorPlan": "Creator",
      "users.monthly": "Monthly",
      "users.yearly": "Yearly",
      "users.taskCount": `${values?.count ?? 0} tasks`,
      "users.viewTasks": `View tasks for ${values?.email ?? ""}`,
      "users.minutesUsed": `${values?.minutes ?? 0} minutes used`,
      "users.activeTime": `Active session: ${values?.duration ?? ""}`,
      "users.offline": "Offline",
      "users.adminBadge": "Admin",
      "users.legacyBadge": "1080p kept",
      "users.saveChanges": "Save changes",
      "users.externalSubscriptionActive": "Active external subscription",
      "users.planUpdateFailed": "Failed to update plan",
      "savingDots": "Saving...",
    };
    return messages[key] ?? key;
  },
}));

const user = {
  id: "user-1",
  email: "person@example.com",
  name: "Person",
  isAdmin: false,
  plan: "free",
  subscriptionStatus: "inactive",
  subscriptionProvider: null,
  billingPeriodStart: null,
  billingPeriodEnd: null,
  legacyHd: false,
};

describe("AdminUserCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn());
    mockPresence.value = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    mockPresence.value = null;
  });

  it("shows a real-time timer only while the user has an active session", () => {
    vi.useFakeTimers();
    const now = Date.now();
    mockPresence.value = {
      activeSince: new Date(now - 1_000).toISOString(),
      lastSeenAt: new Date(now).toISOString(),
    };
    render(
      <AdminUserCard
        user={user}
        taskCount={0}
        selected={false}
        isCurrentUser={false}
        minutesUsed={0}
        joinedLabel="joined today"
      />,
    );

    expect(screen.getByText("Active session: 00:00:01")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(3_000));
    expect(screen.getByText("Active session: 00:00:04")).toBeInTheDocument();
  });

  it("stops counting after the user's last heartbeat", () => {
    vi.useFakeTimers();
    const now = Date.now();
    mockPresence.value = {
      activeSince: new Date(now - 10_000).toISOString(),
      lastSeenAt: new Date(now - 9_000).toISOString(),
    };
    render(
      <AdminUserCard
        user={user}
        taskCount={0}
        selected={false}
        isCurrentUser={false}
        minutesUsed={0}
        joinedLabel="joined today"
      />,
    );

    expect(screen.getByText("Active session: 00:00:10")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(3_000));
    expect(screen.getByText("Active session: 00:00:11")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(3_000));
    expect(screen.getByText("Active session: 00:00:11")).toBeInTheDocument();
  });

  it("does not show a timer when the user has no active session", () => {
    render(
      <AdminUserCard
        user={user}
        taskCount={0}
        selected={false}
        isCurrentUser={false}
        minutesUsed={0}
        joinedLabel="joined today"
      />,
    );

    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.queryByText(/Active session:/)).not.toBeInTheDocument();
  });

  it.each([
    ["free", "border-red-500/70", "bg-red-500/5"],
    ["pro", "border-emerald-500/70", "bg-emerald-500/5"],
    ["scale", "border-blue-500/70", "bg-blue-500/5"],
  ])("colors the saved %s plan card", (plan, borderClass, backgroundClass) => {
    render(
      <AdminUserCard
        user={{ ...user, plan }}
        taskCount={0}
        selected={false}
        isCurrentUser={false}
        minutesUsed={0}
        joinedLabel="joined today"
      />,
    );

    expect(screen.getByRole("article")).toHaveClass(borderClass, backgroundClass);
  });

  it("shows user categories and refreshes the current user's plan after saving", async () => {
    const refreshBillingSummary = vi.spyOn(billingSummary, "notifyBillingSummaryChanged");
    vi.mocked(fetch).mockResolvedValue(Response.json({ user: { id: user.id } }));
    render(
      <AdminUserCard
        user={user}
        taskCount={4}
        selected={false}
        isCurrentUser
        minutesUsed={12}
        joinedLabel="person@example.com · joined today"
      />,
    );

    for (const category of ["User", "Plan", "Tasks", "Action"]) {
      expect(screen.getByRole("heading", { name: category })).toBeInTheDocument();
    }
    const tasksLink = screen.getByRole("link", { name: "View tasks for person@example.com" });
    expect(tasksLink).toHaveTextContent("4 tasks");
    expect(tasksLink).toHaveAttribute("href", "/admin?user=user-1#user-task-explorer");
    expect(screen.getByRole("button", { name: "Make admin" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save plan" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Select a plan"), { target: { value: "scale" } });
    fireEvent.change(screen.getByLabelText("Plan duration"), { target: { value: "year" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      "/api/admin/users/user-1/plan",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ plan: "scale", interval: "year" }),
      }),
    ));
    expect(refresh).toHaveBeenCalled();
    expect(refreshBillingSummary).toHaveBeenCalledOnce();
  });

  it("hides delete for the current user", () => {
    const props = { user, taskCount: 0, selected: false, minutesUsed: 0, joinedLabel: "joined today" };
    const { unmount } = render(<AdminUserCard {...props} isCurrentUser={false} />);
    expect(screen.getByRole("button", { name: "Delete account" })).toBeInTheDocument();
    unmount();
    render(<AdminUserCard {...props} isCurrentUser />);
    expect(screen.queryByRole("button", { name: "Delete account" })).not.toBeInTheDocument();
  });
});
