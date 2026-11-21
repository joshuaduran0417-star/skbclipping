import { DELETE } from "./route";
import { cancelActiveWork, prepareAccountDeletion } from "@/server/account-deletion";
import { getPrismaClient } from "@/server/prisma";
import { getServerSession } from "@/server/session";

vi.mock("@/server/session", () => ({ getServerSession: vi.fn() }));
vi.mock("@/server/prisma", () => ({ getPrismaClient: vi.fn() }));
vi.mock("@/server/account-deletion", () => {
  class StripeCancelError extends Error {
    constructor() {
      super("STRIPE_CANCEL_FAILED");
    }
  }
  return { prepareAccountDeletion: vi.fn(), cancelActiveWork: vi.fn(), StripeCancelError };
});

const target = {
  email: "a@b.com",
  is_admin: false,
  subscription_provider: null,
  subscription_status: "inactive",
};

function makeRequest(body: unknown) {
  const request = new Request("http://localhost/api/admin/users/user-1", {
    method: "DELETE",
    body: JSON.stringify(body),
  });
  const json = vi.spyOn(request, "json");
  return { request, json };
}

const call = (body: unknown = { confirmEmail: "a@b.com" }, id = "user-1") =>
  DELETE(makeRequest(body).request, { params: Promise.resolve({ id }) });

describe("DELETE /api/admin/users/[id]", () => {
  const user = { findUnique: vi.fn(), count: vi.fn(), delete: vi.fn() };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: "admin-1", is_admin: true } } as never);
    vi.mocked(getPrismaClient).mockReturnValue({ user } as never);
    user.findUnique.mockResolvedValue(target);
    user.count.mockResolvedValue(2);
    user.delete.mockResolvedValue({});
    vi.mocked(prepareAccountDeletion).mockResolvedValue(undefined);
    vi.mocked(cancelActiveWork).mockResolvedValue(undefined);
  });

  it("B1: 401 without a session and never reads the body", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null as never);
    const { request, json } = makeRequest({ confirmEmail: "a@b.com" });

    const response = await DELETE(request, { params: Promise.resolve({ id: "user-1" }) });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(json).not.toHaveBeenCalled();
  });

  it("B2: 403 for a non-admin and nothing is deleted", async () => {
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: "u-2", is_admin: false } } as never);

    const response = await call();

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Forbidden" });
    expect(prepareAccountDeletion).not.toHaveBeenCalled();
    expect(user.delete).not.toHaveBeenCalled();
  });

  it("B3: 400 CANNOT_DELETE_SELF", async () => {
    const response = await call({ confirmEmail: "a@b.com" }, "admin-1");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "CANNOT_DELETE_SELF" });
    expect(user.delete).not.toHaveBeenCalled();
  });

  it("B4: 404 USER_NOT_FOUND", async () => {
    user.findUnique.mockResolvedValue(null);

    const response = await call();

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "USER_NOT_FOUND" });
  });

  it.each([{}, { confirmEmail: 5 }, { confirmEmail: "other@b.com" }, null])(
    "B5: 400 EMAIL_MISMATCH for %j",
    async (body) => {
      const response = await call(body);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "EMAIL_MISMATCH" });
      expect(user.delete).not.toHaveBeenCalled();
    },
  );

  it("B5: matches the email ignoring case and surrounding spaces", async () => {
    const response = await call({ confirmEmail: "  A@B.com " });

    expect(response.status).toBe(200);
    expect(user.delete).toHaveBeenCalled();
  });

  it("B6: 409 LAST_ADMIN when the target is the only admin", async () => {
    user.findUnique.mockResolvedValue({ ...target, is_admin: true });
    user.count.mockResolvedValue(1);

    const response = await call();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "LAST_ADMIN" });
    expect(user.count).toHaveBeenCalledWith({ where: { is_admin: true } });
    expect(user.delete).not.toHaveBeenCalled();
  });

  it("B7: 502 when Stripe cancel fails, without cancelling work or deleting", async () => {
    const { StripeCancelError } = await import("@/server/account-deletion");
    vi.mocked(prepareAccountDeletion).mockRejectedValue(new StripeCancelError());

    const response = await call();

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "STRIPE_CANCEL_FAILED" });
    expect(cancelActiveWork).not.toHaveBeenCalled();
    expect(user.delete).not.toHaveBeenCalled();
  });

  it("B8: warns about an active App Store subscription", async () => {
    user.findUnique.mockResolvedValue({
      ...target,
      subscription_provider: "apple",
      subscription_status: "active",
    });

    const response = await call();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true, warnings: ["APP_STORE_SUBSCRIPTION_ACTIVE"] });
  });

  it("B9: prepares, cancels work, deletes in order and logs without email", async () => {
    const order: string[] = [];
    vi.mocked(prepareAccountDeletion).mockImplementation(async () => {
      order.push("prepare");
    });
    vi.mocked(cancelActiveWork).mockImplementation(async () => {
      order.push("cancelWork");
    });
    user.delete.mockImplementation(async () => {
      order.push("delete");
      return {};
    });

    const response = await call();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true, warnings: [] });
    expect(order).toEqual(["prepare", "cancelWork", "delete"]);
    expect(prepareAccountDeletion).toHaveBeenCalledWith("user-1", { cancelStripe: true });
    expect(cancelActiveWork).toHaveBeenCalledWith("user-1");
    expect(user.delete).toHaveBeenCalledWith({ where: { id: "user-1" } });
    expect(console.info).toHaveBeenCalledWith("Admin deleted user", { adminId: "admin-1", targetId: "user-1" });
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain("a@b.com");
  });

  it("returns 500 on an unexpected error", async () => {
    user.delete.mockRejectedValue(new Error("db down"));

    const response = await call();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});
