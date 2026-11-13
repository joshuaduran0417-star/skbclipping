import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { notifyBillingSummaryChanged, useBillingSummary } from "./use-billing-summary";

afterEach(() => {
  cleanup();
  notifyBillingSummaryChanged();
  vi.unstubAllGlobals();
});

it("reloads billing summary when the current user's plan changes", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ plan: "free" }))
    .mockResolvedValueOnce(Response.json({ plan: "pro" }));
  vi.stubGlobal("fetch", fetchMock);
  const { result } = renderHook(() => useBillingSummary(true));

  await waitFor(() => expect(result.current[0]?.plan).toBe("free"));
  act(() => notifyBillingSummaryChanged());
  await waitFor(() => expect(result.current[0]?.plan).toBe("pro"));

  expect(fetchMock).toHaveBeenCalledTimes(2);
});
