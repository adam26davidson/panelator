import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFactoryReset } from "./boards";
import { useBoardTimezone, useSetTimezone, useTimezones } from "./timezone";

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

afterEach(() => vi.unstubAllGlobals());

describe("the timezone queries (spec 248 AC-1, AC-6, AC-8)", () => {
  it("reads the board's timezone under [timezone, id] and the list under [timezones]", async () => {
    const fetch = vi.fn(async (path: string) =>
      path.endsWith("/timezones")
        ? reply(200, { zones: [{ name: "UTC", utc_offset_s: 0 }] })
        : reply(200, { timezone: "UTC" }),
    );
    vi.stubGlobal("fetch", fetch);
    const { client, wrapper } = setup();
    const a = renderHook(() => useBoardTimezone("b 1"), { wrapper });
    const b = renderHook(() => useTimezones(), { wrapper });
    await waitFor(() => expect(a.result.current.data).toEqual({ timezone: "UTC" }));
    await waitFor(() => expect(b.result.current.data?.zones).toHaveLength(1));
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["/api/v0/boards/b%201/timezone", "/api/v0/timezones"]);
    expect(client.getQueryData(["timezone", "b 1"])).toEqual({ timezone: "UTC" });
    expect(client.getQueryData(["timezones"])).toBeDefined();
  });

  it("sets the cached timezone from a 200 and sends one call for a double press", async () => {
    const fetch = vi.fn(async () => reply(200, { sent: true, timezone: "Europe/Berlin" }));
    vi.stubGlobal("fetch", fetch);
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useSetTimezone(), { wrapper });
    let results: unknown[] = [];
    await act(async () => {
      results = await Promise.all([
        result.current.run("b1", "Europe/Berlin"),
        result.current.run("b1", "Europe/Berlin"),
      ]);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      "/api/v0/boards/b1/timezone",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ timezone: "Europe/Berlin" }) }),
    );
    expect(results).toEqual([{ sent: true, timezone: "Europe/Berlin" }, undefined]);
    expect(client.getQueryData(["timezone", "b1"])).toEqual({ timezone: "Europe/Berlin" });
  });

  it("leaves the cache alone and throws when the write fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply(503, { error: "unavailable", message: "down" })),
    );
    const { client, wrapper } = setup();
    client.setQueryData(["timezone", "b1"], { timezone: "UTC" });
    const { result } = renderHook(() => useSetTimezone(), { wrapper });
    await act(async () => {
      await expect(result.current.run("b1", "Europe/Berlin")).rejects.toMatchObject({ code: "unavailable" });
    });
    expect(client.getQueryData(["timezone", "b1"])).toEqual({ timezone: "UTC" });
  });

  it.each([
    [200, { sent: true }],
    [404, { error: "not_found", message: "x" }],
  ])("a factory reset answering %i drops the board's timezone and keeps the zone list", async (status, body) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply(status, body)),
    );
    const { client, wrapper } = setup();
    client.setQueryData(["timezone", "b1"], { timezone: "UTC" });
    client.setQueryData(["timezone", "b2"], { timezone: "UTC" });
    client.setQueryData(["timezones"], { zones: [] });
    const { result } = renderHook(() => useFactoryReset(), { wrapper });
    await act(async () => {
      await result.current.run("b1").catch(() => undefined);
    });
    expect(client.getQueryData(["timezone", "b1"])).toBeUndefined();
    expect(client.getQueryData(["timezone", "b2"])).toBeDefined();
    expect(client.getQueryData(["timezones"])).toBeDefined();
  });
});
