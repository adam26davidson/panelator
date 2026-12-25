import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKPOINT_PATHS, CHECKPOINT_POSITIONS, exportCheckpoint, parseCheckpoint, type CheckpointDeps } from "../src/recovery/checkpoint.ts";
import { buildSyntheticState, ev, put, snapshotTree, tempRoot } from "./helpers/synthetic-state.ts";

const limits = { max_entries: 10_000, max_depth: 16, max_bytes: 1 << 26, attempts: 3 };
const deps = (over: Partial<CheckpointDeps> = {}): CheckpointDeps => ({ now: () => Date.parse("2026-12-25T12:00:00.789Z"), randomId: () => "gen-1", limits, ...over });
const doc = (dest: string) => parseCheckpoint(readFileSync(join(dest, "checkpoint.json"), "utf8"))!;

describe("spec 457 AC-2 to AC-4: the checkpoint export", () => {
  it("refuses with a code, reading and creating nothing", async () => {
    const root = tempRoot();
    await buildSyntheticState(root);
    const before = snapshotTree(root);
    const out = tempRoot();
    const r = (a: string, b: string, d = deps()) => exportCheckpoint(a, b, d);
    expect(r("rel/root", join(out, "d"))).toEqual({ outcome: "refused", code: "path-invalid" });
    expect(r(root, `${out}/a/../d`)).toEqual({ outcome: "refused", code: "path-invalid" });
    expect(r(root, join(root, "inside"))).toEqual({ outcome: "refused", code: "path-overlap" });
    expect(r(root, root)).toEqual({ outcome: "refused", code: "path-overlap" });
    expect(r(join(out, "d"), out)).toEqual({ outcome: "refused", code: "path-overlap" });
    writeFileSync(join(out, "full"), "x");
    expect(r(root, join(out, "full"))).toEqual({ outcome: "refused", code: "dest-not-empty" });
    mkdirSync(join(out, "nonempty")); writeFileSync(join(out, "nonempty", "f"), "x");
    expect(r(root, join(out, "nonempty"))).toEqual({ outcome: "refused", code: "dest-not-empty" });
    mkdirSync(join(out, "target")); symlinkSync(join(out, "target"), join(out, "link"));
    expect(r(root, join(out, "link"))).toEqual({ outcome: "refused", code: "dest-not-empty" });
    for (const bad of [0, -1, 1.5, NaN]) expect(r(root, join(out, "d"), deps({ limits: { ...limits, attempts: bad } }))).toEqual({ outcome: "refused", code: "limits-invalid" });
    expect(existsSync(join(out, "d"))).toBe(false);
    expect(snapshotTree(root)).toEqual(before);
  });

  it("copies the files, with modes, counts and a deterministic document", async () => {
    const root = tempRoot();
    await buildSyntheticState(root);
    put(root, "claims/9.json.tmp", "partial"); put(root, "notify/x.lock", "l");
    symlinkSync(join(root, "main-checks.json"), join(root, "console", "linked"));
    const before = snapshotTree(root);
    const a = join(tempRoot(), "dest"), b = join(tempRoot(), "dest");
    const res = exportCheckpoint(root, a, deps());
    expect(res).toMatchObject({ outcome: "exported", attempts: 1 });
    expect(exportCheckpoint(root, b, deps())).toMatchObject({ outcome: "exported" });
    expect(readFileSync(join(a, "checkpoint.json"))).toEqual(readFileSync(join(b, "checkpoint.json")));
    const d = doc(a);
    expect(Object.keys(JSON.parse(readFileSync(join(a, "checkpoint.json"), "utf8")))).toEqual(["format", "version", "generation", "at", "attempts", "paths", "files", "positions", "incomplete_tails", "skipped", "complete"]);
    expect(d.at).toBe("2026-12-25T12:00:00Z");
    expect(d.skipped).toEqual({ links: 1, others: 0, in_flight: 2 });
    expect(d.paths.map((p) => p.path)).toEqual([...CHECKPOINT_PATHS]);
    expect(d.paths.find((p) => p.path === "merge-watch.json")!.present).toBe(false);
    expect(d.files.map((f) => f.path)).toContain("claims/1.json");
    expect(d.files.map((f) => f.path)).not.toContain("claims/9.json.tmp");
    expect(existsSync(join(a, "files", "claims", "9.json.tmp"))).toBe(false);
    expect(existsSync(join(a, "files", "console", "linked"))).toBe(false);
    expect(d.positions.map((p) => p.path)).toEqual(["actions/log.jsonl", "events/2026-11.jsonl", "events/2026-12.jsonl", "parameters/history.jsonl", "questions/log.jsonl"]);
    expect(existsSync(join(a, "files", "events"))).toBe(false);
    expect(statSync(join(a, "files")).mode & 0o777).toBe(0o700);
    expect(statSync(join(a, "files", "claims", "1.json")).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(a, "files", "claims", "1.json"))).toEqual(readFileSync(join(root, "claims", "1.json")));
    expect(snapshotTree(root)).toEqual(before);
    expect(CHECKPOINT_POSITIONS).toContain("events");
  });

  it("parseCheckpoint accepts the document and refuses altered forms", async () => {
    const root = tempRoot();
    await buildSyntheticState(root);
    const dest = join(tempRoot(), "d");
    exportCheckpoint(root, dest, deps());
    const text = readFileSync(join(dest, "checkpoint.json"), "utf8");
    const v = JSON.parse(text);
    expect(parseCheckpoint(text)).not.toBeNull();
    for (const alter of [(o: any) => { o.extra = 1; }, (o: any) => { o.version = 2; }, (o: any) => { o.complete = false; }, (o: any) => { o.files[0].sha256 = "ABC"; }, (o: any) => { o.files[0].path = "../x"; }, (o: any) => { o.files[0].path = "/abs"; }, (o: any) => { o.paths[0].path = "a//b"; }, (o: any) => { o.at = "2026-12-25 12:00:00"; }, (o: any) => { delete o.skipped; }]) {
      const c = JSON.parse(text); alter(c);
      expect(parseCheckpoint(JSON.stringify(c))).toBeNull();
    }
    expect(parseCheckpoint("{")).toBeNull();
    expect(v.files.length).toBeGreaterThan(0);
  });

  it("a whole file replaced by rename during the first pass: the second pass holds the new content", async () => {
    const root = tempRoot();
    await buildSyntheticState(root);
    const dest = join(tempRoot(), "d");
    const res = exportCheckpoint(root, dest, deps({ hook: ({ pass, path }) => { if (pass === 1 && path === "claims/1.json") { writeFileSync(join(root, "claims", "new.tmp.x"), "{\"new\":true}"); renameSync(join(root, "claims", "new.tmp.x"), join(root, "claims", "2.json")); } } }));
    expect(res).toMatchObject({ outcome: "exported", attempts: 2 });
    expect(readFileSync(join(dest, "files", "claims", "2.json"), "utf8")).toBe("{\"new\":true}");
    expect(doc(dest).attempts).toBe(2);
  });

  it("an append during every pass gives busy with dest empty, for a checkpoint file and for an event file", async () => {
    for (const target of ["questions/log.jsonl", "events/2026-12.jsonl", "console/changes.jsonl", "telegram/pending.json"]) {
      const root = tempRoot();
      await buildSyntheticState(root);
      const dest = join(tempRoot(), "d");
      mkdirSync(dest);
      const hook = ({ pass }: { pass: number }) => { if (target.endsWith(".jsonl")) appendFileSync(join(root, target), ev(`x${pass}`)); else appendFileSync(join(root, target), " "); };
      const res = exportCheckpoint(root, dest, deps({ hook: target === "questions/log.jsonl" ? hook : ({ pass, path }) => { if (path === (target === "events/2026-12.jsonl" ? "events/2026-12.jsonl" : target)) hook({ pass }); } }));
      expect(res).toEqual({ outcome: "busy" });
      expect(readdirSync(dest)).toEqual([]);
    }
    const root = tempRoot();
    await buildSyntheticState(root);
    const dest = join(tempRoot(), "never");
    expect(exportCheckpoint(root, dest, deps({ hook: () => appendFileSync(join(root, "events/2026-12.jsonl"), ev("y")) }))).toEqual({ outcome: "busy" });
    expect(existsSync(dest)).toBe(false);
  });

  it("an interrupted append: the copy ends at the last newline and the tail is in the document", async () => {
    const root = tempRoot();
    await buildSyntheticState(root);
    appendFileSync(join(root, "console/changes.jsonl"), "{\"id\":2,\"tru");
    appendFileSync(join(root, "events/2026-12.jsonl"), "{\"id\":\"torn");
    const dest = join(tempRoot(), "d");
    expect(exportCheckpoint(root, dest, deps())).toMatchObject({ outcome: "exported" });
    const copy = readFileSync(join(dest, "files", "console/changes.jsonl"), "utf8");
    expect(copy.endsWith("\n")).toBe(true);
    expect(copy).not.toContain("tru");
    const d = doc(dest);
    expect(d.incomplete_tails).toEqual([{ path: "console/changes.jsonl", bytes: 12 }, { path: "events/2026-12.jsonl", bytes: 11 }]);
    const ev12 = d.positions.find((p) => p.path === "events/2026-12.jsonl")!;
    expect(ev12.bytes).toBe(statSync(join(root, "events/2026-12.jsonl")).size - 11);
  });

  it("too-large for each limit leaves nothing", async () => {
    for (const lim of [{ max_entries: 5 }, { max_depth: 1 }, { max_bytes: 10 }]) {
      const root = tempRoot();
      await buildSyntheticState(root);
      put(root, "agents/a/b/c.json", "x");
      const dest = join(tempRoot(), "d");
      mkdirSync(dest);
      expect(exportCheckpoint(root, dest, deps({ limits: { ...limits, ...lim } }))).toEqual({ outcome: "too-large" });
      expect(readdirSync(dest)).toEqual([]);
    }
  });
});
