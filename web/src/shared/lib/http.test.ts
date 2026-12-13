import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiFailure, apiRequest } from "./http";

const reply = (status: number, body: string) => vi.fn(async () => new Response(body, { status, statusText: "X" }));

afterEach(() => vi.unstubAllGlobals());

describe("apiRequest", () => {
  it("sends a JSON body with its content type and parses a success", async () => {
    const fetchMock = reply(200, '{"a":1}');
    vi.stubGlobal("fetch", fetchMock);
    expect(await apiRequest("PUT", "/api/v0/x", { b: 2 })).toEqual({ a: 1 });
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/v0/x");
    expect(init.method).toBe("PUT");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(init.body).toBe('{"b":2}');
  });
  it("resolves a 204 with no body as undefined", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    expect(await apiRequest("DELETE", "/api/v0/account")).toBeUndefined();
  });
  it("sends no content type without a body", async () => {
    const fetchMock = reply(200, "{}");
    vi.stubGlobal("fetch", fetchMock);
    await apiRequest("GET", "/api/v0/x");
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toBeUndefined();
  });
  it("parses a failure as ApiError", async () => {
    vi.stubGlobal("fetch", reply(409, '{"error":"stale","message":"old","revision":3}'));
    const failure = await apiRequest("PUT", "/p", {}).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ApiFailure);
    expect((failure as ApiFailure).code).toBe("stale");
    expect((failure as ApiFailure).error.revision).toBe(3);
  });
  it("turns a body that is not an ApiError into unreachable with the status", async () => {
    vi.stubGlobal("fetch", reply(502, "<html>bad gateway</html>"));
    const failure = (await apiRequest("GET", "/p").catch((e: unknown) => e)) as ApiFailure;
    expect(failure.code).toBe("unreachable");
    expect(failure.message).toContain("502");
  });
  it("turns a dropped connection into unreachable with its message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const failure = (await apiRequest("GET", "/p").catch((e: unknown) => e)) as ApiFailure;
    expect(failure.code).toBe("unreachable");
    expect(failure.message).toBe("Failed to fetch");
  });
});
