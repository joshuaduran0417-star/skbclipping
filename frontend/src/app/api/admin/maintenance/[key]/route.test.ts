import { PATCH } from "./route";
import { getPrismaClient } from "@/server/prisma";
import { getServerSession } from "@/server/session";

vi.mock("@/server/session", () => ({ getServerSession: vi.fn() }));
vi.mock("@/server/prisma", () => ({ getPrismaClient: vi.fn() }));

const patch = (body: unknown, key = "live") =>
  PATCH(
    new Request(`http://localhost/api/admin/maintenance/${key}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ key }) },
  );

describe("/api/admin/maintenance/[key]", () => {
  const siteMaintenance = { updateMany: vi.fn() };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "admin-1", is_admin: true },
    } as never);
    vi.mocked(getPrismaClient).mockReturnValue({ siteMaintenance } as never);
    siteMaintenance.updateMany.mockResolvedValue({ count: 1 });
  });

  it("is admin-only", async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "user-1", is_admin: false },
    } as never);
    expect((await patch({ enabled: true })).status).toBe(403);

    vi.mocked(getServerSession).mockResolvedValue(null as never);
    expect((await patch({ enabled: true })).status).toBe(401);
    expect(siteMaintenance.updateMany).not.toHaveBeenCalled();
  });

  it("updates a maintenance switch and records the admin", async () => {
    const response = await patch({ enabled: true }, "live");

    expect(response.status).toBe(200);
    expect(siteMaintenance.updateMany).toHaveBeenCalledWith({
      where: { key: "live" },
      data: { enabled: true, updated_by: "admin-1" },
    });
  });

  it("rejects unknown keys and invalid values", async () => {
    expect((await patch({ enabled: true }, "not-a-section")).status).toBe(404);
    expect((await patch({ enabled: "yes" })).status).toBe(400);
    expect((await patch({ enabled: true, updated_by: "user-2" })).status).toBe(400);
  });

  it("returns not found when a configured row is missing", async () => {
    siteMaintenance.updateMany.mockResolvedValue({ count: 0 });
    expect((await patch({ enabled: false })).status).toBe(404);
  });

  it("B11: invalid JSON or an array body returns 400 without updating", async () => {
    const raw = (body: string) =>
      PATCH(
        new Request("http://localhost/api/admin/maintenance/live", { method: "PATCH", body }),
        { params: Promise.resolve({ key: "live" }) },
      );
    expect((await raw("{not json")).status).toBe(400);
    expect((await raw("[true]")).status).toBe(400);
    expect(siteMaintenance.updateMany).not.toHaveBeenCalled();
  });

  it("B12: updateMany failure returns 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    siteMaintenance.updateMany.mockRejectedValue(new Error("db down"));
    const response = await patch({ enabled: true });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});
