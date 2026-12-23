import { afterEach, describe, expect, it, vi } from "vitest";
import { apiBytes, apiUpload } from "./upload";

class FakeXhr {
  static last: FakeXhr;
  upload: { onprogress?: (e: { loaded: number; total: number; lengthComputable: boolean }) => void } = {};
  status = 0;
  statusText = "";
  responseText = "";
  headers: Record<string, string> = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  method = "";
  url = "";
  sent: unknown;
  constructor() {
    FakeXhr.last = this;
  }
  open(m: string, u: string) {
    this.method = m;
    this.url = u;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send(b: unknown) {
    this.sent = b;
  }
  abort() {
    this.onabort?.();
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("apiUpload", () => {
  it("reports progress and resolves the parsed success", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const seen: number[] = [];
    const p = apiUpload<{ a: number }>("POST", "/x", new Blob(["abcd"]), {
      contentType: "image/png",
      onProgress: (s) => seen.push(s),
    });
    const x = FakeXhr.last;
    expect(x.headers["Content-Type"]).toBe("image/png");
    x.upload.onprogress?.({ loaded: 2, total: 4, lengthComputable: true });
    x.status = 201;
    x.responseText = '{"a":1}';
    x.onload?.();
    expect(await p).toEqual({ a: 1 });
    expect(seen).toEqual([2]);
  });
  it("fails with the backend's ApiError, or the status when the body is not one", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const p = apiUpload("POST", "/x", new Blob(["a"]), { contentType: "image/png" });
    FakeXhr.last.status = 400;
    FakeXhr.last.responseText = '{"error":"invalid","message":"bad"}';
    FakeXhr.last.onload?.();
    await expect(p).rejects.toMatchObject({ status: 400, code: "invalid", message: "bad" });
    const q = apiUpload("POST", "/x", new Blob(["a"]), { contentType: "image/png" });
    FakeXhr.last.status = 413;
    FakeXhr.last.statusText = "Too Large";
    FakeXhr.last.responseText = "";
    FakeXhr.last.onload?.();
    await expect(q).rejects.toMatchObject({ status: 413, code: "unreachable" });
  });
  it("fails as unreachable with status 0 when there is no answer, and on abort", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const p = apiUpload("POST", "/x", new Blob(["a"]), { contentType: "image/png" });
    FakeXhr.last.onerror?.();
    await expect(p).rejects.toMatchObject({ status: 0, code: "unreachable" });
    const ctl = new AbortController();
    const q = apiUpload("POST", "/x", new Blob(["a"]), { contentType: "image/png", signal: ctl.signal });
    ctl.abort();
    await expect(q).rejects.toMatchObject({ status: 0 });
  });
});

describe("apiBytes", () => {
  it("returns the body's bytes and fails like apiRequest", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))),
    );
    expect(await apiBytes("/f")).toEqual(new Uint8Array([1, 2, 3]));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"error":"not_found","message":"gone"}', { status: 404 })),
    );
    await expect(apiBytes("/f")).rejects.toMatchObject({ code: "not_found", status: 404 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("down"))),
    );
    await expect(apiBytes("/f")).rejects.toMatchObject({ code: "unreachable", status: 0 });
  });
});
