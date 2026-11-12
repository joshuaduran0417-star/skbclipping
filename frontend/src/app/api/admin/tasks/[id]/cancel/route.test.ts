import { POST } from "./route";
import { fetchBackend } from "@/server/backend-api";
import { getServerSession } from "@/server/session";

vi.mock("@/server/backend-api", async () => {
  const actual = await vi.importActual<typeof import("@/server/backend-api")>("@/server/backend-api");
  return { ...actual, fetchBackend: vi.fn() };
});
vi.mock("@/server/session", () => ({ getServerSession: vi.fn() }));

describe("/api/admin/tasks/[id]/cancel", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  const post = () =>
    POST(new Request("http://localhost/api/admin/tasks/task-1/cancel", { method: "POST" }), {
      params: Promise.resolve({ id: "task-1" }),
    });

  it("requires a signed-in admin", async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "user-1", is_admin: false },
    } as never);

    expect((await post()).status).toBe(403);
    expect(fetchBackend).not.toHaveBeenCalled();
  });

  it("forwards the administrator identity so the backend can authorize cancellation", async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "admin-1", is_admin: true },
    } as never);
    vi.mocked(fetchBackend).mockResolvedValue(
      Response.json({ cancelled: true, status: "cancelled" }),
    );

    const response = await post();

    expect(response.status).toBe(200);
    expect(fetchBackend).toHaveBeenCalledWith("/tasks/task-1/cancel", {
      method: "POST",
      userId: "admin-1",
      cache: "no-store",
    });
  });
});
