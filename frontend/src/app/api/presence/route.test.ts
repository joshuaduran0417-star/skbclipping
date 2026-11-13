import { DELETE, POST } from "./route";

const presenceMocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  upsert: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock("@/server/session", () => ({
  getServerSession: presenceMocks.getServerSession,
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    userPresence: {
      findUnique: presenceMocks.findUnique,
      update: presenceMocks.update,
      upsert: presenceMocks.upsert,
      deleteMany: presenceMocks.deleteMany,
    },
  },
}));

describe("/api/presence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    presenceMocks.getServerSession.mockResolvedValue({
      user: { id: "user-1" },
      session: { id: "session-1", createdAt: new Date("2026-11-12T20:00:00.000Z") },
    });
  });

  it("starts a session timer on the first heartbeat", async () => {
    presenceMocks.findUnique.mockResolvedValue(null);

    const response = await POST();

    expect(response.status).toBe(200);
    expect(presenceMocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { sessionId: "session-1" },
      create: expect.objectContaining({
        sessionId: "session-1",
        userId: "user-1",
        activeSince: new Date("2026-11-12T20:00:00.000Z"),
      }),
      update: expect.objectContaining({ userId: "user-1" }),
    }));
  });

  it("does not restart a recently active session on each heartbeat", async () => {
    presenceMocks.findUnique.mockResolvedValue({ lastSeenAt: new Date(Date.now() - 10_000) });

    const response = await POST();

    expect(response.status).toBe(200);
    expect(presenceMocks.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { sessionId: "session-1" },
      data: { lastSeenAt: expect.any(Date) },
    }));
    expect(presenceMocks.upsert).not.toHaveBeenCalled();
  });

  it("requires an authenticated session for heartbeats", async () => {
    presenceMocks.getServerSession.mockResolvedValue(null);

    const response = await POST();

    expect(response.status).toBe(401);
    expect(presenceMocks.findUnique).not.toHaveBeenCalled();
  });

  it("clears the session timer on sign out", async () => {
    const response = await DELETE();

    expect(response.status).toBe(204);
    expect(presenceMocks.deleteMany).toHaveBeenCalledWith({ where: { sessionId: "session-1" } });
  });
});
