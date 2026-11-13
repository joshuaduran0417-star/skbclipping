import { PATCH } from "./route";
import { getPrismaClient } from "@/server/prisma";
import { getServerSession } from "@/server/session";

vi.mock("@/server/session", () => ({ getServerSession: vi.fn() }));
vi.mock("@/server/prisma", () => ({ getPrismaClient: vi.fn() }));

const patch = (body: unknown) =>
  PATCH(
    new Request("http://localhost/api/admin/users/user-1/plan", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "user-1" }) },
  );

describe("/api/admin/users/[id]/plan", () => {
  const user = { findUnique: vi.fn(), updateMany: vi.fn() };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "admin-1", is_admin: true },
    } as never);
    vi.mocked(getPrismaClient).mockReturnValue({ user } as never);
    user.findUnique.mockResolvedValue({
      subscription_provider: null,
      subscription_status: "inactive",
    });
    user.updateMany.mockResolvedValue({ count: 1 });
  });

  it("is admin-only", async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "user-2", is_admin: false },
    } as never);

    expect((await patch({ plan: "pro", interval: "month" })).status).toBe(403);
    expect(user.updateMany).not.toHaveBeenCalled();
  });

  it("rejects unsupported plans and intervals", async () => {
    expect((await patch({ plan: "scale-ish", interval: "month" })).status).toBe(400);
    expect((await patch({ plan: "pro", interval: "weekly" })).status).toBe(400);
    expect(user.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["pro", "month", 28, 31],
    ["scale", "year", 365, 366],
  ] as const)("assigns %s for a %s period", async (plan, interval, minDays, maxDays) => {
    const before = Date.now();
    const response = await patch({ plan, interval });
    const after = Date.now();
    const body = await response.json();
    const update = user.updateMany.mock.calls[0][0];
    const end = update.data.billing_period_end as Date;
    const days = (end.getTime() - (update.data.billing_period_start as Date).getTime()) / 86_400_000;

    expect(response.status).toBe(200);
    expect(body.user).toMatchObject({ id: "user-1", plan, subscription_provider: "admin" });
    expect(update.data).toMatchObject({
      plan,
      subscription_status: "active",
      subscription_provider: "admin",
      legacy_hd: false,
    });
    expect(update.data.billing_period_start.getTime()).toBeGreaterThanOrEqual(before);
    expect(update.data.billing_period_start.getTime()).toBeLessThanOrEqual(after);
    expect(days).toBeGreaterThanOrEqual(minDays);
    expect(days).toBeLessThanOrEqual(maxDays);
  });

  it("does not replace an active external subscription", async () => {
    user.findUnique.mockResolvedValue({
      subscription_provider: "stripe",
      subscription_status: "active",
    });

    expect((await patch({ plan: "scale", interval: "month" })).status).toBe(409);
    expect(user.updateMany).not.toHaveBeenCalled();
  });

  it("removes a manual plan when setting the account to free", async () => {
    user.findUnique.mockResolvedValue({
      subscription_provider: "admin",
      subscription_status: "active",
    });

    const response = await patch({ plan: "free", interval: "month" });
    expect(response.status).toBe(200);
    expect(user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          plan: "free",
          subscription_status: "inactive",
          subscription_provider: null,
          billing_period_end: null,
        }),
      }),
    );
  });
});
