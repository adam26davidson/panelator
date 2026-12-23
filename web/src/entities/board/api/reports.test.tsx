import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBoardErrorCounts, useBoardReports } from "./reports";

class FakeSource {
  static all: FakeSource[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  closed = false;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSource.all.push(this);
  }
  close() {
    this.closed = true;
  }
  send(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
  fail() {
    this.onerror?.({});
  }
}
const open = () => FakeSource.all.filter((s) => !s.closed);
const line = (text: string) => ({ level: "info", placement: "a", received_at: "2026-12-12T10:00:00Z", text });
const reports = (...texts: string[]) => ({ type: "reports", reports: { errors: [], logs: texts.map(line) } });

let fetchCalls: string[];
let answer: () => Promise<Response>;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

function setVisibility(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSource.all = [];
  fetchCalls = [];
  answer = () => json({ errors: [], logs: [] });
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      fetchCalls.push(String(url));
      return answer();
    }),
  );
  setVisibility("visible");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useBoardReports", () => {
  it("opens one stream and applies the first event", async () => {
    const { result } = renderHook(() => useBoardReports("b1"));
    expect(open()).toHaveLength(1);
    expect(open()[0]?.url).toBe("/api/v0/boards/b1/live");
    expect(result.current.reports).toBeUndefined();
    act(() => open()[0]?.send(reports("x")));
    expect(result.current.reports?.logs).toHaveLength(1);
    expect(result.current.following).toBe(true);
    await tick(60_000);
    expect(fetchCalls).toEqual([]);
  });

  it("reopens 1 second after an end that followed an event, keeping the state", async () => {
    const { result } = renderHook(() => useBoardReports("b1"));
    act(() => open()[0]?.send(reports("x")));
    act(() => open()[0]?.fail());
    expect(open()).toHaveLength(0);
    expect(result.current.following).toBe(true);
    expect(result.current.reports?.logs).toHaveLength(1);
    await tick(999);
    expect(open()).toHaveLength(0);
    await tick(1);
    expect(open()).toHaveLength(1);
    expect(result.current.reports?.logs).toHaveLength(1);
  });

  it("waits 1, 2 and 4 seconds after failed attempts, and not following reads the route", async () => {
    const { result } = renderHook(() => useBoardReports("b1"));
    act(() => open()[0]?.fail());
    expect(result.current.following).toBe(false);
    expect(FakeSource.all).toHaveLength(1);
    await tick(1000);
    expect(FakeSource.all).toHaveLength(2);
    act(() => open()[0]?.fail());
    await tick(1999);
    expect(FakeSource.all).toHaveLength(2);
    await tick(1);
    expect(FakeSource.all).toHaveLength(3);
    act(() => open()[0]?.fail());
    await tick(3999);
    expect(FakeSource.all).toHaveLength(3);
    await tick(1);
    expect(FakeSource.all).toHaveLength(4);
    expect(fetchCalls[0]).toBe("/api/v0/boards/b1/reports");
  });

  it("fails a silent stream after 5 seconds", async () => {
    const { result } = renderHook(() => useBoardReports("b1"));
    await tick(4999);
    expect(result.current.following).toBe(true);
    await tick(1);
    expect(FakeSource.all[0]?.closed).toBe(true);
    expect(result.current.following).toBe(false);
  });

  it("closes while hidden and opens at once when visible again", async () => {
    renderHook(() => useBoardReports("b1"));
    act(() => open()[0]?.send(reports("x")));
    act(() => setVisibility("hidden"));
    expect(open()).toHaveLength(0);
    await tick(60_000);
    expect(FakeSource.all).toHaveLength(1);
    act(() => setVisibility("visible"));
    expect(open()).toHaveLength(1);
  });

  it("closes the stream and every timer on unmount", async () => {
    const { unmount } = renderHook(() => useBoardReports("b1"));
    act(() => open()[0]?.fail());
    unmount();
    expect(open()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("counts every attempt as failed without an event stream reader", async () => {
    vi.stubGlobal("EventSource", undefined);
    const { result } = renderHook(() => useBoardReports("b1"));
    expect(result.current.following).toBe(false);
    await tick(0);
    expect(fetchCalls).toHaveLength(1);
    await tick(15_000);
    expect(fetchCalls).toHaveLength(2);
    await tick(15_000);
    expect(fetchCalls).toHaveLength(3);
  });

  it("stops reading once a stream's first event arrives", async () => {
    const { result } = renderHook(() => useBoardReports("b1"));
    act(() => open()[0]?.fail());
    await tick(1000);
    act(() => open()[0]?.send(reports("x")));
    expect(result.current.following).toBe(true);
    const before = fetchCalls.length;
    await tick(60_000);
    expect(fetchCalls.length).toBe(before);
  });

  it("leaves out a read's answer that arrives after an event", async () => {
    let release: (r: Response) => void = () => {};
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    const { result } = renderHook(() => useBoardReports("b1"));
    act(() => open()[0]?.fail());
    await tick(0);
    await tick(1000);
    act(() => open()[0]?.send(reports("event")));
    await act(async () => {
      release(new Response(JSON.stringify({ errors: [], logs: [line("read")] }), { status: 200 }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.reports?.logs[0]?.text).toBe("event");
  });

  it("keeps the state on a failed read and gives its code and message", async () => {
    const { result } = renderHook(() => useBoardReports("b1"));
    act(() => open()[0]?.send(reports("x")));
    act(() => open()[0]?.fail());
    act(() => open()[0]?.fail());
    answer = () => json({ error: { code: "unavailable", message: "later" } }, 503);
    act(() => open()[0]?.fail());
    await tick(1000);
    act(() => open()[0]?.fail());
    await tick(0);
    expect(result.current.reports?.logs).toHaveLength(1);
    expect(result.current.failure?.code).toBeTruthy();
    answer = () => json({ errors: [], logs: [] });
    await tick(15_000);
    expect(result.current.failure).toBeNull();
  });

  it("refresh reads only when not following", async () => {
    const { result } = renderHook(() => useBoardReports("b1"));
    act(() => open()[0]?.send(reports("x")));
    act(() => result.current.refresh());
    expect(fetchCalls).toHaveLength(0);
    act(() => open()[0]?.fail());
    await tick(1000);
    act(() => open()[0]?.fail());
    await tick(0);
    const n = fetchCalls.length;
    act(() => result.current.refresh());
    expect(fetchCalls.length).toBe(n + 1);
  });
});

describe("useBoardErrorCounts", () => {
  it("counts errors, leaving out a failed read", async () => {
    vi.useRealTimers();
    const errors = [1, 2, 3].map((n) => ({ detail: "", error: "trap", placement: `p${n}`, reported_at: "x" }));
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.includes("/a/")
          ? json({ errors, logs: [] })
          : url.includes("/b/")
            ? json({ errors: [], logs: [] })
            : json({ error: { code: "not_found", message: "no" } }, 404),
      ),
    );
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useBoardErrorCounts(["a", "b", "c"]), { wrapper });
    await vi.waitFor(() => expect(result.current).toEqual({ a: 3, b: 0 }));
  });
});
