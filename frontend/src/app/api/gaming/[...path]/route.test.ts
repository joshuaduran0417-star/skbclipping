import { GET, POST } from "./route";
import { fetchBackend } from "@/server/backend-api";
import { getServerSession } from "@/server/session";

vi.mock("@/server/session", () => ({ getServerSession: vi.fn() }));
vi.mock("@/server/backend-api", async () => ({
  ...await vi.importActual<typeof import("@/server/backend-api")>("@/server/backend-api"),
  fetchBackend: vi.fn(),
}));

const signed = "https://storage.example/source/video.mp4?signature=private";
const context = (path: string[]) => ({ params: Promise.resolve({ path }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: "owner" } } as never);
});

afterEach(() => vi.unstubAllGlobals());

it("follows signed source media with Range without forwarding session credentials", async () => {
  vi.mocked(fetchBackend).mockResolvedValue(
    new Response(null, { status: 307, headers: { Location: signed } }),
  );
  const bytes = new Uint8Array([0, 0, 0, 32, 102, 116, 121, 112]);
  const storageFetch = vi.fn().mockResolvedValue(
    new Response(bytes, {
      status: 206,
      headers: {
        "Content-Type": "video/mp4",
        "Content-Range": "bytes 0-7/1000",
        "Content-Length": "8",
        "Accept-Ranges": "bytes",
      },
    }),
  );
  vi.stubGlobal("fetch", storageFetch);

  const request = new Request("https://app.example/api/gaming/projects/project-1/media", {
    headers: {
      Range: "bytes=0-7",
      "If-Range": '"etag"',
      Accept: "video/*",
      Cookie: "private-session",
      Authorization: "Bearer private",
      "x-supoclip-signature": "private",
    },
  });
  const response = await GET(request, context(["projects", "project-1", "media"]));

  expect(response.status).toBe(206);
  expect(response.headers.get("content-range")).toBe("bytes 0-7/1000");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  expect(storageFetch).toHaveBeenCalledWith(
    signed,
    expect.objectContaining({ credentials: "omit", signal: request.signal, cache: "no-store" }),
  );
  expect(storageFetch.mock.calls[0][1].headers).toEqual({
    accept: "video/*",
    "if-range": '"etag"',
    range: "bytes=0-7",
  });
});

it("requires a session before proxying Gaming requests", async () => {
  vi.mocked(getServerSession).mockResolvedValue(null);
  const response = await GET(
    new Request("https://app.example/api/gaming/projects"),
    context(["projects"]),
  );
  expect(response.status).toBe(401);
  expect(fetchBackend).not.toHaveBeenCalled();
});

it("forwards project CRUD to the authenticated Gaming API", async () => {
  vi.mocked(fetchBackend).mockResolvedValue(new Response("created", { status: 201 }));
  const response = await POST(
    new Request("https://app.example/api/gaming/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task_id: "task-1" }),
    }),
    context(["projects"]),
  );
  expect(response.status).toBe(201);
  expect(fetchBackend).toHaveBeenCalledWith(
    "/gaming/projects",
    expect.objectContaining({ method: "POST", userId: "owner" }),
  );
});

it("rejects malformed redirects and unsafe paths", async () => {
  vi.mocked(fetchBackend).mockResolvedValue(
    new Response(null, { status: 307, headers: { Location: "file:///private" } }),
  );
  const badRedirect = await GET(
    new Request("https://app.example/api/gaming/projects/project-1/media"),
    context(["projects", "project-1", "media"]),
  );
  expect(badRedirect.status).toBe(502);

  vi.mocked(fetchBackend).mockClear();
  const traversal = await GET(
    new Request("https://app.example/api/gaming/../tasks"),
    context(["..", "tasks"]),
  );
  expect(traversal.status).toBe(404);
  expect(fetchBackend).not.toHaveBeenCalled();
});
