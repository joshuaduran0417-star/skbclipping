import { NextIntlClientProvider } from "next-intl";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import adminMessages from "../../../messages/en/admin.json";
import { AdminPresenceProvider } from "./admin-presence-provider";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Unavailable" }, { status: 502 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("shows a non-blocking status and retries instead of triggering the error overlay", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { unmount } = render(
    <NextIntlClientProvider locale="en" messages={{ admin: adminMessages }}>
      <AdminPresenceProvider>
        <p>Admin users</p>
      </AdminPresenceProvider>
    </NextIntlClientProvider>,
  );

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Live session times are temporarily unavailable",
  );
  expect(screen.getByText("Admin users")).toBeInTheDocument();
  expect(consoleError).not.toHaveBeenCalled();
  expect(consoleWarn).toHaveBeenCalledTimes(1);
  unmount();
});

function renderProvider() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ admin: adminMessages }}>
      <AdminPresenceProvider>
        <p>Admin users</p>
      </AdminPresenceProvider>
    </NextIntlClientProvider>,
  );
}

const presenceCalls = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === "/api/admin/user-presence");

it("hides the status after presence recovers", async () => {
  vi.useFakeTimers();
  try {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ error: "Unavailable" }, { status: 502 }))
      .mockResolvedValue(Response.json({ presences: [] }));
    const { unmount } = renderProvider();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("status")).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    unmount();
  } finally {
    vi.useRealTimers();
  }
});

it("backs off admin presence polling", async () => {
  vi.useFakeTimers();
  try {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { unmount } = renderProvider();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(presenceCalls()).toHaveLength(1);

    await act(() => vi.advanceTimersByTimeAsync(9_999));
    expect(presenceCalls()).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(presenceCalls()).toHaveLength(2);

    await act(() => vi.advanceTimersByTimeAsync(19_999));
    expect(presenceCalls()).toHaveLength(2);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(presenceCalls()).toHaveLength(3);
    unmount();
  } finally {
    vi.useRealTimers();
  }
});
