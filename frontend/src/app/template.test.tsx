import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pathname: "/create",
  settings: [] as Array<{ key: string; enabled: boolean }>,
  isAdmin: false,
  anonymous: false,
  findManyThrows: false,
  sessionThrows: false,
  findMany: vi.fn(),
  getServerSession: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-pathname": state.pathname }),
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    siteMaintenance: {
      findMany: async (...args: unknown[]) => {
        state.findMany(...args);
        if (state.findManyThrows) throw new Error("db down");
        return state.settings;
      },
    },
  },
}));

vi.mock("@/server/session", () => ({
  getServerSession: async () => {
    state.getServerSession();
    if (state.sessionThrows) throw new Error("auth down");
    return state.anonymous ? null : { user: { id: "user-1", is_admin: state.isAdmin } };
  },
}));

vi.mock("@/components/maintenance-notice", () => ({
  MaintenanceNotice: ({ section }: { section: string }) => (
    <div role="status" data-testid="maintenance-notice" data-section={section} />
  ),
}));

import MaintenanceTemplate from "./template";

beforeEach(() => {
  state.pathname = "/create";
  state.settings = [];
  state.isAdmin = false;
  state.anonymous = false;
  state.findManyThrows = false;
  state.sessionThrows = false;
  state.findMany.mockClear();
  state.getServerSession.mockClear();
  delete process.env.MAINTENANCE_MODE;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.MAINTENANCE_MODE;
});

const renderAt = async (pathname: string) => {
  state.pathname = pathname;
  render(await MaintenanceTemplate({ children: <p>Page content</p> }));
};
const expectNotice = (section: string) =>
  expect(screen.getByTestId("maintenance-notice")).toHaveAttribute("data-section", section);
const expectChildren = () => {
  expect(screen.getByText("Page content")).toBeInTheDocument();
  expect(screen.queryByTestId("maintenance-notice")).not.toBeInTheDocument();
};

it("blocks an enabled section without blocking unrelated sections", async () => {
  state.settings = [{ key: "create", enabled: true }];
  const blocked = await MaintenanceTemplate({ children: <p>Page content</p> });
  const blockedView = render(blocked);
  expect(screen.getByTestId("maintenance-notice")).toHaveAttribute("data-section", "create");

  blockedView.unmount();
  state.pathname = "/live";
  const available = await MaintenanceTemplate({ children: <p>Live page</p> });
  render(available);
  expect(screen.getByText("Live page")).toBeInTheDocument();
  expect(screen.queryByTestId("maintenance-notice")).not.toBeInTheDocument();
});

it("keeps maintenance sections available to administrators", async () => {
  state.settings = [{ key: "create", enabled: true }];
  state.isAdmin = true;
  const page = await MaintenanceTemplate({ children: <p>Create page</p> });
  render(page);

  expect(screen.getByText("Create page")).toBeInTheDocument();
  expect(screen.queryByTestId("maintenance-notice")).not.toBeInTheDocument();
});

it("B1: bypass paths render children without querying the database", async () => {
  state.settings = [{ key: "global", enabled: true }];
  for (const path of ["/sign-in", "/forgot-password", "/reset-password"]) {
    await renderAt(path);
    expectChildren();
    cleanup();
  }
  expect(state.findMany).not.toHaveBeenCalled();
});

it("B2: findMany failure is logged and children render (fail open)", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  state.findManyThrows = true;
  await renderAt("/create");
  expect(error).toHaveBeenCalled();
  expectChildren();
});

it("B3: MAINTENANCE_MODE=true shows the global notice without active rows", async () => {
  process.env.MAINTENANCE_MODE = "true";
  await renderAt("/create");
  expectNotice("global");
});

it("B4: global wins over an active section", async () => {
  state.settings = [
    { key: "global", enabled: true },
    { key: "create", enabled: true },
  ];
  await renderAt("/create");
  expectNotice("global");
});

it("B5: a section does not affect /admin but global does", async () => {
  state.settings = [{ key: "create", enabled: true }];
  await renderAt("/admin");
  expectChildren();
  cleanup();

  state.settings = [{ key: "global", enabled: true }];
  await renderAt("/admin");
  expectNotice("global");
});

it("B6: / without session shows the landing, with a non-admin session shows create", async () => {
  state.settings = [{ key: "create", enabled: true }];
  state.anonymous = true;
  await renderAt("/");
  expectChildren();
  cleanup();

  state.anonymous = false;
  await renderAt("/");
  expectNotice("create");
});

it("B7: /settings/api-keys with only agents active shows agents", async () => {
  state.settings = [{ key: "agents", enabled: true }];
  await renderAt("/settings/api-keys");
  expectNotice("agents");
});

it("B8: library maintenance does not block the task editor", async () => {
  state.settings = [{ key: "library", enabled: true }];
  await renderAt("/tasks/t1/edit");
  expectChildren();
});

it("B10: getServerSession is not called when nothing is active", async () => {
  await renderAt("/create");
  expectChildren();
  expect(state.getServerSession).not.toHaveBeenCalled();
});

it("B13: getServerSession failure is logged and the global notice shows", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  state.settings = [{ key: "global", enabled: true }];
  state.sessionThrows = true;
  await renderAt("/create");
  expect(error).toHaveBeenCalled();
  expectNotice("global");
});
