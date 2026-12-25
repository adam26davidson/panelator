import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs } from "../src/capture-fs.ts";
import { exportHosting, readExport } from "../src/hosting-export.ts";
import { fakeHosting, fakeClock, response } from "./fake-hosting.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
afterEach(cleanTemp);
const limits = { max_pages: 3, max_requests: 80, attempts: 3, max_wait_s: 20 };
const req = (over: Record<string, unknown> = {}) => ({ owner: "o", name: "r", dataset: "github-hosting-metadata", dest: join(tempDir(), "export"), limits, accept_denied: [] as string[], marks: [100, 999], ...over });
async function run(handler?: Parameters<typeof fakeHosting>[0], over: Record<string, unknown> = {}) {
  const fake = fakeHosting(handler); const clock = fakeClock(); const request = req(over);
  const result = await exportHosting({ fs: realCaptureFs, transport: fake.transport, ...clock }, request as never);
  const docPath = join(request.dest as string, "export.json");
  return { fake, clock, request: request as ReturnType<typeof req> & { dest: string }, result, doc: existsSync(docPath) ? JSON.parse(readFileSync(docPath, "utf8")) : null };
}
const kind = (d: any, k: string) => d.kinds.find((x: any) => x.kind === k);
const repo = { id: 1, name: "r", default_branch: "main", has_discussions: false };
const dRepo = { ...repo, has_discussions: true };
const base = (p: string) => (p === "/repos/o/r" ? response(repo) : p.endsWith("/protection") ? response({ message: "Branch not protected" }, 404) : null);
const allBytes = (dir: string): string => { let s = ""; const walk = (d: string): void => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else s += readFileSync(p, "utf8"); } }; walk(dir); return s; };

describe("458 hosting export (more)", () => {
  it("keeps per-parent reviews and discussion comments, with sanitized replies, and reads them offline", async () => {
    const handler = (p: string, q: Record<string, unknown>) => {
      const b = p === "/repos/o/r" ? response(dRepo) : base(p); if (b) return b;
      if (p.endsWith("/issues/comments")) return response([{ id: 100, issue_url: "https://x/issues/1", body: "decision", user: { login: "m" } }]);
      if (p.endsWith("/issues")) return response([{ id: 10, number: 1, title: "i" }]);
      if (p.endsWith("/pulls")) return response([{ id: 20, number: 5, title: "p", merged_at: "t", head: { sha: "abc" } }, { id: 21, number: 6 }]);
      if (p.endsWith("/pulls/5/reviews")) return response([{ id: 31, state: "APPROVED", user: { login: "m" }, commit_id: "abc", SECRET: "SECRET" }, { id: 32, state: "COMMENTED" }]);
      if (p.endsWith("/pulls/6/reviews")) return response([{ id: 33, state: "APPROVED" }]);
      if (p.startsWith("query") && p.includes("discussions(")) return response({ data: { repository: { discussions: { pageInfo: { hasNextPage: false }, nodes: [{ id: "D1", number: 7, title: "d" }] } } } });
      if (p.startsWith("query")) return response({ data: { repository: { discussion: { comments: { pageInfo: { hasNextPage: false }, nodes: [{ id: "C1", body: "c", replies: { totalCount: 1, nodes: [{ id: "R1", body: "r", SECRET: "SECRET", url: "https://SECRET" }] } }] } } } } });
      return response([]);
    };
    const a = await run(handler, { marks: [100, 999] });
    expect(kind(a.doc, "pull-reviews")).toMatchObject({ state: "complete", count: 3, file: "files/pull-reviews.jsonl" });
    expect(kind(a.doc, "discussion-comments")).toMatchObject({ state: "complete", count: 1 });
    expect(a.doc.gaps.orphan_reviews).toBe(0); expect(a.doc.gaps.unresolved_marks).toEqual([999]);
    const bytes = allBytes(a.request.dest); expect(bytes).not.toContain("SECRET");
    const r = readExport(realCaptureFs, a.request.dest); if (r.status !== "verified") throw Error(r.status);
    const reps = (r.objects["discussion-comments"][0] as any)["replies.nodes"]; expect(Object.keys(reps[0])).toEqual(["id", "databaseId", "author.login", "body", "createdAt", "updatedAt"]);
    expect(r.objects["pull-reviews"].map((o: any) => o.pull_number)).toEqual([5, 5, 6]);
    // offline: nothing but the reader
    expect(r.objects["issues"][0]).toMatchObject({ number: 1 }); expect(r.objects["issue-comments"][0]).toMatchObject({ id: 100 });
  });
  it("a response header holding SECRET never reaches any written byte, export.json included", async () => {
    const a = await run((p) => base(p) ?? response([{ id: 1, number: 1, SECRET: "SECRET" }], 200, { "x-secret": "SECRET", etag: "SECRET" }));
    expect(allBytes(a.request.dest)).not.toContain("SECRET");
  });
  it("a third page that fails every attempt gives partial page-failed and keeps the first pages", async () => {
    const a = await run((p, q) => { const b = base(p); if (b) return b; if (p.endsWith("/issues") && q.page === 3) throw Error("down"); return p.endsWith("/issues") ? response([{ id: Number(q.page), number: Number(q.page) }], 200, { link: '<x>; rel="next"' }) : response([]); }, { limits: { ...limits, max_pages: 5 } });
    expect(kind(a.doc, "issues")).toMatchObject({ state: "partial", codes: ["page-failed"], count: 2 }); expect(a.doc.complete).toBe(false);
  });
  it("a per-parent list that stays incomplete makes pull-reviews partial", async () => {
    const a = await run((p) => base(p) ?? (p.endsWith("/pulls") ? response([{ id: 20, number: 5 }]) : p.endsWith("/reviews") ? response({ bad: 1 }) : response([])));
    expect(kind(a.doc, "pull-reviews")).toMatchObject({ state: "partial" }); expect(kind(a.doc, "pull-reviews").codes).toContain("page-invalid");
  });
  it("primary rate limit resets within budget: one wait of reset-now+1", async () => {
    let n = 0; const reset = String(Date.parse("2026-03-01T00:00:00Z") / 1000 + 5);
    const a = await run((p) => (n++ === 0 ? response({}, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset }) : base(p) ?? response([])));
    expect(a.clock.waits).toEqual([6]); expect(a.doc.complete).toBe(true);
  });
  it("a rate limit in a per-parent list is rate-limited, never page-failed, with one or two parents", async () => {
    const mk = (n: number, first429: boolean) => (p: string) => base(p) ?? (p.endsWith("/pulls") ? response(Array.from({ length: n }, (_, i) => ({ id: 20 + i, number: 5 + i }))) : p.endsWith("/pulls/5/reviews") ? (first429 ? response({}, 429, { "retry-after": "999" }) : response([{ id: 31 }])) : p.endsWith("/pulls/6/reviews") ? response([{ id: 33 }]) : response([]));
    const one = await run(mk(1, true));
    expect(kind(one.doc, "pull-reviews")).toMatchObject({ state: "rate-limited", codes: ["rate-limited"] });
    const two = await run(mk(2, true));
    expect(kind(two.doc, "pull-reviews")).toMatchObject({ state: "rate-limited", codes: ["rate-limited"] });
    expect(kind(two.doc, "pull-review-comments")).toMatchObject({ state: "not-attempted", codes: ["rate-limited"] });
    const late = await run((p) => (p.endsWith("/pulls/6/reviews") ? response({}, 429, { "retry-after": "999" }) : mk(2, false)(p)));
    expect(kind(late.doc, "pull-reviews")).toMatchObject({ state: "partial", count: 1, codes: ["rate-limited"] });
  });
  it("a wait-budget rate limit in a list is rate-limited, not page-failed", async () => {
    const a = await run((p) => base(p) ?? (p.endsWith("/labels") ? response({}, 429, { "retry-after": "999" }) : response([])));
    expect(kind(a.doc, "labels")).toMatchObject({ state: "rate-limited", codes: ["rate-limited"] });
    expect(kind(a.doc, "milestones")).toMatchObject({ state: "not-attempted", codes: ["rate-limited"] });
  });
  it("a denial part way through a list is http-denied, not page-failed", async () => {
    const a = await run((p, q) => base(p) ?? (p.endsWith("/issues") ? (q.page === 2 ? response({}, 401) : response([{ id: 1, number: 1 }], 200, { link: 'rel="next"' })) : response([])));
    expect(kind(a.doc, "issues")).toMatchObject({ state: "partial", codes: ["http-denied"] });
  });
  it("repository-unread, discussions off, wait-budget, 5xx and 403 denial", async () => {
    const a = await run(() => response({}, 500)); expect(kind(a.doc, "repository").state).toBe("unavailable"); expect(kind(a.doc, "labels").codes).toEqual(["repository-unread"]);
    const b = await run(); expect(kind(b.doc, "discussions").state).toBe("not-present"); expect(kind(b.doc, "discussion-comments").state).toBe("not-present"); expect(b.fake.calls.some((c) => c.path.startsWith("query"))).toBe(false);
    const c = await run(() => { throw Error("x"); }, { limits: { ...limits, max_wait_s: 1 } });
    expect(c.fake.calls).toHaveLength(2); expect(kind(c.doc, "labels")).toMatchObject({ state: "not-attempted", codes: ["wait-budget"] });
    const d = await run((p) => base(p) ?? (p.endsWith("/milestones") ? response({}, 403) : response([]))); expect(kind(d.doc, "milestones").state).toBe("denied");
  });
  it("refusals write nothing and request nothing; every byte and order is deterministic", async () => {
    const clock = fakeClock();
    for (const [over, code] of [[{ limits: { ...limits, max_pages: 0 } }, "limits-invalid"], [{ dest: "rel/x" }, "path-invalid"], [{ dest: "/a/../b" }, "path-invalid"]] as const) {
      const f = fakeHosting(); const r = req(over as never); const res = await exportHosting({ fs: realCaptureFs, transport: f.transport, ...clock }, r as never);
      expect(res).toMatchObject({ status: "refused", codes: [code] }); expect(f.calls).toHaveLength(0);
    }
    const r = req(); mkdirSync(r.dest, { recursive: true }); writeFileSync(join(r.dest, "x"), "1"); const f = fakeHosting();
    expect(await exportHosting({ fs: realCaptureFs, transport: f.transport, ...clock }, r as never)).toMatchObject({ status: "refused", codes: ["dest-not-empty"] }); expect(f.calls).toHaveLength(0); expect(readdirSync(r.dest)).toEqual(["x"]);
    const h = (p: string) => base(p) ?? (p.endsWith("/issues") ? response([{ id: 2, number: 2 }, { id: 1, number: 1 }]) : response([]));
    const a = await run(h); const b = await run(h); expect(allBytes(a.request.dest)).toBe(allBytes(b.request.dest));
    expect(Object.keys(a.doc)).toEqual(["format", "version", "dataset", "source", "repository", "at", "complete", "accepted_denied", "kinds", "requests", "waited_s", "gaps", "unsupported", "files"]);
    expect(readFileSync(join(a.request.dest, "files/issues.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).number)).toEqual([1, 2]);
  });
  it("gaps: numbers, attachments, orphans, and null when a kind is incomplete", async () => {
    const h = (p: string) => base(p) ?? (p.endsWith("/issues") ? response([{ id: 1, number: 1, body: "![x](https://github.com/user-attachments/assets/abc)" }, { id: 3, number: 3 }]) : p.endsWith("/issues/comments") ? response([{ id: 5, issue_url: "https://x/issues/9", body: "c" }]) : response([]));
    const a = await run(h); expect(a.doc.gaps).toMatchObject({ number_gaps: [2], attachment_links: 1, orphan_comments: 1, orphan_reviews: 0 });
    const b = await run((p) => base(p) ?? (p.endsWith("/issues") ? response({ bad: 1 }) : response([]))); expect(b.doc.gaps.number_gaps).toBeNull(); expect(b.doc.gaps.attachment_links).toBeNull();
  });
  it("readExport fails closed with each code", async () => {
    const a = await run(); const d = a.request.dest;
    const doc = JSON.parse(readFileSync(join(d, "export.json"), "utf8"));
    const f0 = doc.files[0].path;
    const orig = readFileSync(join(d, f0), "utf8");
    writeFileSync(join(d, f0), orig + " "); expect(readExport(realCaptureFs, d).status).toBe("digest-mismatch"); writeFileSync(join(d, f0), orig);
    const bad = JSON.parse(JSON.stringify(doc)); bad.files.push({ path: "files/pulls.jsonl", bytes: 1, sha256: "0".repeat(64) });
    writeFileSync(join(d, "export.json"), JSON.stringify(bad)); expect(readExport(realCaptureFs, d).status).toBe("file-missing");
    writeFileSync(join(d, "export.json"), "{"); expect(readExport(realCaptureFs, d).status).toBe("export-invalid");
    const b = await run((p) => base(p) ?? (p.endsWith("/issues") ? response([{ id: 1, number: 1 }]) : response([])));
    const dd = JSON.parse(readFileSync(join(b.request.dest, "export.json"), "utf8")); const fp = join(b.request.dest, "files/issues.jsonl");
    const line = "not json\n"; writeFileSync(fp, line); dd.files = dd.files.map((f: any) => f.path === "files/issues.jsonl" ? { ...f, bytes: line.length, sha256: require("node:crypto").createHash("sha256").update(line).digest("hex") } : f);
    writeFileSync(join(b.request.dest, "export.json"), JSON.stringify(dd)); expect(readExport(realCaptureFs, b.request.dest).status).toBe("line-invalid");
  });
});
