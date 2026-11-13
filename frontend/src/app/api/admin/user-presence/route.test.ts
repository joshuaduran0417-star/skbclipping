import { GET } from "./route";

const presenceMocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock("@/server/session", () => ({
  getServerSession: presenceMocks.getServerSession,
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    userPresence: {
      findMany: presenceMocks.findMany,
    },
  },
}));

describe("/api/admin/user-presence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("requires an administrator", async () => {
    presenceMocks.getServerSession.mockResolvedValue({ user: { id: "user-1", is_admin: false } });

    const response = await GET();

    expect(response.status).toBe(403);
    expect(presenceMocks.findMany).not.toHaveBeenCalled();
  });

  it("returns one live presence per active user", async () => {
    const activeSince = new Date("2026-11-12T20:00:00.000Z");
    const lastSeenAt = new Date("2026-11-12T20:01:00.000Z");
    presenceMocks.getServerSession.mockResolvedValue({ user: { id: "admin-1", is_admin: true } });
    presenceMocks.findMany.mockResolvedValue([
      { userId: "user-1", activeSince, lastSeenAt },
      { userId: "user-1", activeSince: new Date(activeSince.getTime() + 1_000), lastSeenAt: new Date(lastSeenAt.getTime() + 1_000) },
    ]);

    const response = await GET();

    await expect(response.json()).resolves.toEqual({
      presences: [{
        userId: "user-1",
        activeSince: activeSince.toISOString(),
        lastSeenAt: new Date(lastSeenAt.getTime() + 1_000).toISOString(),
      }],
    });
    expect(presenceMocks.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        lastSeenAt: { gte: expect.any(Date) },
        session: { expiresAt: { gt: expect.any(Date) } },
      },
      orderBy: { activeSince: "asc" },
    }));
  });
});
