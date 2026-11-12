import { GET } from "./route";
import { fetchBackend } from "@/server/backend-api";
import { getServerSession } from "@/server/session";

vi.mock("@/server/backend-api", async () => {
  const actual = await vi.importActual<typeof import("@/server/backend-api")>("@/server/backend-api");
  return { ...actual, fetchBackend: vi.fn() };
});
vi.mock("@/server/session", () => ({ getServerSession: vi.fn() }));

describe("/api/admin/users/[id]/library", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("requires a signed-in admin", async () => {
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: "user-1", is_admin: false } } as never);

    const response = await GET(new Request("http://localhost/api/admin/users/user-2/library"), {
      params: Promise.resolve({ id: "user-2" }),
    });

    expect(response.status).toBe(403);
    expect(fetchBackend).not.toHaveBeenCalled();
  });

  it("forwards the selected user library through the authenticated backend", async () => {
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: "admin-1", is_admin: true } } as never);
    vi.mocked(fetchBackend).mockResolvedValue(Response.json({ tasks: [] }));

    const response = await GET(new Request("http://localhost/api/admin/users/user-2/library"), {
      params: Promise.resolve({ id: "user-2" }),
    });

    expect(response.status).toBe(200);
    expect(fetchBackend).toHaveBeenCalledWith("/admin/users/user-2/library", {
      method: "GET",
      userId: "admin-1",
      cache: "no-store",
    });
  });
});
