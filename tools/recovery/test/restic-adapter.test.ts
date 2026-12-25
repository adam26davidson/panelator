import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { KeyedResult, KeyedRunOptions, KeyedRunner } from "../src/key-binding.ts";
import { checkLocation } from "../src/repository.ts";
import { RESTIC_VERSION, resticRepository } from "../src/restic-repository.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ok = (stdout = ""): KeyedResult => ({ code: 0, stdout, stderr: "" });
const VER = ok("restic 0.20.0 compiled with go1.27.4 on linux/amd64\n");

class Rec implements KeyedRunner {
  calls: Array<{ args: string[]; options?: KeyedRunOptions }> = [];
  reply: (args: string[]) => KeyedResult;
  constructor(reply: (args: string[]) => KeyedResult) { this.reply = reply; }
  run(args: string[], options?: KeyedRunOptions): KeyedResult { this.calls.push({ args, options }); return this.reply(args); }
}
const sub = (c: Rec["calls"][number]): string[] => c.args.slice(3);

describe("spec 449 AC-1: the pin", () => {
  it("holds exactly the five values", () => {
    const j = JSON.parse(readFileSync(join(here, "..", "restic.json"), "utf8"));
    expect(j).toEqual({
      version: "0.20.0", platform: "linux-x64",
      url: "https://github.com/restic/restic/releases/download/v0.20.0/restic_0.20.0_linux_amd64.bz2",
      asset_sha256: "0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7",
      binary_sha256: "c109579d3a1a4d26094bef5400ac5645fceb1043414c05f51b8fb48272001c72",
    });
    expect(j.version).toBe(RESTIC_VERSION);
    expect(Object.keys(j)).toEqual(["version", "platform", "url", "asset_sha256", "binary_sha256"]);
  });
});

describe("spec 449 AC-2: the interface", () => {
  it.each(["s3:bucket/x", "sftp:host:/x", "rest:https://host/", "/a/b:c", "a/b", "", "/a/./b", "/a/../b", "/a\0b"])("refuses %j", (p) => {
    expect(checkLocation(p)).not.toBeNull();
  });
  it("accepts an absolute local path", () => { expect(checkLocation("/tmp/x/repo")).toBeNull(); });
  it("repository.ts has no import but type imports and no removing operation", () => {
    const text = readFileSync(join(here, "..", "src", "repository.ts"), "utf8");
    for (const m of text.matchAll(/^\s*import\s+(.*)$/gm)) expect(m[1]!.startsWith("type ")).toBe(true);
    expect(/\bimport\(/.test(text)).toBe(false);
    expect(/remove|delete|forget|prune|changeKey/i.test(text.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))).toBe(false);
  });
});

describe("spec 449 AC-4: the adapter", () => {
  it("refuses a location before any run", () => {
    const r = new Rec(() => VER);
    expect(() => resticRepository(r, "s3:x/y")).toThrow();
    expect(r.calls).toEqual([]);
  });
  it("passes --no-cache and --repo on every run and the exact arguments", () => {
    const snaps = JSON.stringify([
      { id: "b".repeat(64), tags: ["panelator-run:run-2", "panelator-checkpoint:20260102T030405Z"], time: "x" },
      { id: "a".repeat(64), tags: ["panelator-run:run-1", "panelator-checkpoint:20260101T000000Z"] },
      { id: "c".repeat(64), tags: ["other"] },
    ]);
    const summary = `{"message_type":"summary","snapshot_id":"${"d".repeat(64)}","total_bytes_processed":100,"data_added":7}\n`;
    const r = new Rec((a) => (a[3] === "version" ? VER : a[3] === "backup" ? ok(summary) : a[3] === "snapshots" ? ok(snaps) : ok()));
    const repo = resticRepository(r, "/tmp/x/repo");
    expect(repo.kind).toBe("restic");
    expect(repo.location).toBe("/tmp/x/repo");
    expect(repo.version()).toEqual({ outcome: "ok", version: "0.20.0" });
    expect(repo.init()).toEqual({ outcome: "ok" });
    expect(repo.store("/tmp/set", { run: "run-9", checkpoint: "2026-03-04T05:06:07Z" })).toEqual({ outcome: "ok", point: "d".repeat(64), bytes_processed: 100, bytes_added: 7 });
    expect(repo.points()).toEqual({
      outcome: "ok", foreign: 1,
      points: [{ id: "a".repeat(64), run: "run-1", checkpoint: "2026-01-01T00:00:00Z" }, { id: "b".repeat(64), run: "run-2", checkpoint: "2026-01-02T03:04:05Z" }],
    });
    expect(repo.verify({ readData: false }).outcome).toBe("ok");
    expect(repo.verify({ readData: true }).outcome).toBe("ok");
    expect(repo.restore("abc", "/tmp/t").outcome).toBe("ok");
    expect(repo.clearStaleLocks().outcome).toBe("ok");
    for (const c of r.calls) expect(c.args.slice(0, 3)).toEqual(["--no-cache", "--repo", "/tmp/x/repo"]);
    expect(r.calls.map(sub)).toEqual([
      ["version"], ["version"], ["init"],
      ["backup", "--json", "--quiet", "--host", "panelator", "--tag", "panelator-run:run-9", "--tag", "panelator-checkpoint:20260304T050607Z", "."],
      ["snapshots", "--json"], ["check"], ["check", "--read-data"], ["restore", "abc", "--target", "/tmp/t"], ["unlock"],
    ]);
    expect(r.calls[2]!.options).toBeUndefined();
    const backup = r.calls.find((c) => sub(c)[0] === "backup")!;
    expect(backup.options).toEqual({ cwd: "/tmp/set" });
    expect(r.calls.some((c) => c.args.includes("--remove-all"))).toBe(false);
  });
  it("maps exit statuses and keyed outcomes", () => {
    const code = (n: number | null, stderr = ""): KeyedResult => ({ code: n, stdout: "", stderr });
    const cases: Array<[KeyedResult, string]> = [
      [code(10), "no-repository"], [code(11), "locked"], [code(12), "wrong-key"], [code(3), "failed"], [code(null), "no-exit"],
      [code(1, "cred-exec: cannot read credential x\n"), "key-unavailable"],
    ];
    for (const [res, want] of cases) {
      const repo = resticRepository(new Rec((a) => (a[3] === "version" ? VER : res)), "/r");
      expect(repo.verify({ readData: false }).outcome).toBe(want);
      expect(repo.store("/s", { run: "r", checkpoint: "2026-01-01T00:00:00Z" }).outcome).toBe(want);
    }
  });
  it("holds a bad output as bad-output and no text of the tool's output", () => {
    const repo = resticRepository(new Rec((a) => (a[3] === "version" ? VER : ok("SECRET-TEXT not json"))), "/r");
    const s = repo.store("/s", { run: "r", checkpoint: "2026-01-01T00:00:00Z" });
    const p = repo.points();
    expect(s).toEqual({ outcome: "bad-output" });
    expect(p).toEqual({ outcome: "bad-output" });
    expect(JSON.stringify([s, p])).not.toContain("SECRET");
  });
  it("refuses every operation on version 0.19.9 without running the tool again", () => {
    const r = new Rec(() => ok("restic 0.19.9 compiled with go1.2 on linux/amd64\n"));
    const repo = resticRepository(r, "/r");
    expect(repo.init().outcome).toBe("incompatible-version");
    expect(r.calls).toHaveLength(1);
    expect(repo.store("/s", { run: "r", checkpoint: "2026-01-01T00:00:00Z" }).outcome).toBe("incompatible-version");
    expect(repo.points().outcome).toBe("incompatible-version");
    expect(repo.version().outcome).toBe("incompatible-version");
    expect(r.calls).toHaveLength(1);
  });
  it("checks the version again after a version run that gave no number", () => {
    let n = 0;
    const r = new Rec((a) => (a[3] === "version" && n++ === 0 ? { code: 1, stdout: "", stderr: "cred-exec: x\n" } : a[3] === "version" ? VER : ok()));
    const repo = resticRepository(r, "/r");
    expect(repo.init().outcome).toBe("key-unavailable");
    expect(repo.init().outcome).toBe("ok");
  });
  it("no engine file holds the removal command words or reads the environment", () => {
    const dir = join(here, "..", "src");
    for (const f of ["repository.ts", "restic-repository.ts"]) {
      const t = readFileSync(join(dir, f), "utf8");
      expect(/forget|prune|process\.env|process\.argv|fetch\(/.test(t), f).toBe(false);
    }
  });
});
