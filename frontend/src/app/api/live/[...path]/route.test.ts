import { GET, POST } from "./route";
import { fetchBackend } from "@/server/backend-api";
import { getServerSession } from "@/server/session";

vi.mock("@/server/session", () => ({ getServerSession: vi.fn() }));
vi.mock("@/server/backend-api", async () => ({
  ...await vi.importActual<typeof import("@/server/backend-api")>("@/server/backend-api"),
  fetchBackend: vi.fn(),
}));

const context = (value: string[]) => ({ params: Promise.resolve({ path: value }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: "owner" } } as never);
});

it("requires authentication", async () => {
  vi.mocked(getServerSession).mockResolvedValue(null);
  expect((await GET(new Request("https://app.example/"), context(["..", "x"]))).status).toBe(401);
  expect(fetchBackend).not.toHaveBeenCalled();
});

it("rejects traversal segments without contacting the backend", async () => {
  for (const value of [["sessions", ".."], ["..", "account", "affiliate-email"], ["sessions", "a.b"]]) {
    const response = await GET(new Request("https://app.example/"), context(value));
    expect(response.status).toBe(404);
  }
  expect(fetchBackend).not.toHaveBeenCalled();
});

it("rejects an empty path", async () => {
  expect((await GET(new Request("https://app.example/"), context([]))).status).toBe(404);
  expect(fetchBackend).not.toHaveBeenCalled();
});

it("forwards session stop", async () => {
  vi.mocked(fetchBackend).mockResolvedValue(new Response("ok", { status: 200 }));
  const response = await POST(
    new Request("https://app.example/", { method: "POST", body: "{}" }),
    context(["sessions", "s-1", "stop"]),
  );
  expect(response.status).toBe(200);
  expect(vi.mocked(fetchBackend).mock.calls[0][0]).toBe("/live/sessions/s-1/stop");
});
