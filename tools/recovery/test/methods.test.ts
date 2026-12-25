// Spec 449 AC-7 to AC-9: the three snapshot methods.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { fileCopy } from "../src/method-file-copy.ts";
import { jsonlPrefix } from "../src/method-jsonl-prefix.ts";
import { sqliteOnline, vacuumFailure } from "../src/method-sqlite-online.ts";
import { DatasetError } from "../src/method.ts";
import { RunError } from "../src/stage.ts";
import { build, cleanTemp, tempDir } from "./helpers.ts";
import { hooked, runMethod } from "./method-helpers.ts";

afterEach(cleanTemp);
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");
const fail = (f: () => unknown): string => { try { f(); } catch (e) { if (e instanceof DatasetError || e instanceof RunError) return e.code; throw e; } return "none"; };
const allFiles = (dir: string, out: string[] = []): string[] => {
  for (const n of readdirSync(dir, { withFileTypes: true })) n.isDirectory() ? allFiles(join(dir, n.name), out) : out.push(join(dir, n.name));
  return out;
};

describe("spec 449 AC-7: file-copy", () => {
  it("copies regular files with digests, skips links, others and excludes, in byte order", () => {
    const src = tempDir();
    const outside = tempDir();
    writeFileSync(join(outside, "secret"), "OUTSIDE-TARGET-BYTES");
    build(src, { "b.txt": "bee", "a/x": "ex", "a/y/z": "zed", "skip/q": "no", "e": "" });
    symlinkSync(join(outside, "secret"), join(src, "link"));
    symlinkSync(outside, join(src, "dirlink"));
    const r = runMethod(fileCopy, [src], { excludes: [join(src, "skip")] });
    const out = r.run();
    expect(out.files.map((f) => f.path)).toEqual(["data/ds/0/a/x", "data/ds/0/a/y/z", "data/ds/0/b.txt", "data/ds/0/e"]);
    expect(out.files[2]).toEqual({ path: "data/ds/0/b.txt", bytes: 3, sha256: sha("bee") });
    expect(out.counts).toEqual({ files: 4, bytes: 3 + 2 + 3 + 0 });
    expect(out.skipped).toEqual({ links: 2, others: 0 });
    for (const f of allFiles(r.stage.setDir)) expect(readFileSync(f).includes("OUTSIDE-TARGET")).toBe(false);
    expect(existsSync(join(r.stage.setDir, "data/ds/0/skip"))).toBe(false);
  });
  it("fails a missing or unreadable source, and the limits", () => {
    const d = tempDir();
    expect(fail(() => runMethod(fileCopy, [join(d, "nope")]).run())).toBe("source-missing");
    build(d, { "a/b/c/d": "x", "f1": "1", "f2": "2", "f3": "3" });
    expect(fail(() => runMethod(fileCopy, [d], { limits: { max_depth: 2 } }).run())).toBe("depth-limit");
    expect(fail(() => runMethod(fileCopy, [d], { limits: { max_entries: 3 } }).run())).toBe("entry-limit");
    expect(fail(() => runMethod(fileCopy, [d], { limits: { max_scratch_bytes: 2 } }).run())).toBe("scratch-limit");
    expect(fail(() => runMethod(fileCopy, [d], { limits: { max_scratch_inodes: 6 } }).run())).toBe("scratch-limit");
  });
  it("leaves a socket, a FIFO and a device uncopied and counts them as skipped", async () => {
    const d = tempDir();
    build(d, { "plain": "kept" });
    execFileSync("mkfifo", [join(d, "fifo")]);
    const server = createServer();
    await new Promise<void>((res, rej) => { server.once("error", rej); server.listen(join(d, "sock"), res); });
    try {
      // The device is a source of its own: no test can make one inside a directory without privileges.
      const r = runMethod(fileCopy, [d, "/dev/null"]);
      const out = r.run();
      expect(out.skipped).toEqual({ links: 0, others: 3 });
      expect(out.files).toEqual([{ path: "data/ds/0/plain", bytes: 4, sha256: sha("kept") }]);
      expect(out.counts).toEqual({ files: 1, bytes: 4 });
      expect(allFiles(r.stage.setDir).map((f) => f.slice(r.stage.setDir.length + 1))).toEqual(["data/ds/0/plain"]);
    } finally { await new Promise<void>((res) => server.close(() => res())); }
  });
  it("fails an unreadable source with source-denied", () => {
    const d = tempDir();
    build(d, { "open/a": "a", "closed/b": "b", "f": "f" });
    const denied = (op: string, path: string) => hooked((name, args) => { if (name === op && String(args[0]) === path) throw Object.assign(new Error("denied"), { code: "EACCES" }); });
    // The source itself, a directory in it and a file in it, each refused by the file system.
    expect(fail(() => runMethod(fileCopy, [d], { fs: denied("lstat", d) }).run())).toBe("source-denied");
    expect(fail(() => runMethod(fileCopy, [d], { fs: denied("readdir", join(d, "closed")) }).run())).toBe("source-denied");
    const r = runMethod(fileCopy, [d], { fs: denied("openRead", join(d, "f")) });
    expect(fail(() => r.run())).toBe("source-denied");
    expect(allFiles(r.stage.setDir).some((f) => f.endsWith("/f"))).toBe(false);
    // And by real permissions, where the test does not run as a user they do not bind.
    if (process.getuid?.() !== 0) {
      chmodSync(join(d, "closed"), 0o000);
      try { expect(fail(() => runMethod(fileCopy, [d]).run())).toBe("source-denied"); } finally { chmodSync(join(d, "closed"), 0o700); }
      chmodSync(join(d, "f"), 0o000);
      try { expect(fail(() => runMethod(fileCopy, [d]).run())).toBe("source-denied"); } finally { chmodSync(join(d, "f"), 0o600); }
    }
  });
  it("tries again when a file is rewritten, and fails with source-changed when it never settles", () => {
    const d = tempDir();
    const file = join(d, "f");
    writeFileSync(file, "x".repeat(200_000));
    let rewrites = 0;
    const fs = hooked((name) => { if (name === "read" && rewrites < 1) { rewrites++; appendFileSync(file, "more"); } });
    const out = runMethod(fileCopy, [d], { fs }).run();
    expect(out.files[0]!.bytes).toBe(200_004);
    expect(rewrites).toBe(1);
    let n = 0;
    const always = hooked((name) => { if (name === "read") appendFileSync(file, `${n++}`); });
    expect(fail(() => runMethod(fileCopy, [d], { fs: always }).run())).toBe("source-changed");
    const staged = runMethod(fileCopy, [d], { fs: always });
    fail(() => staged.run());
    expect(allFiles(staged.stage.setDir)).toEqual([]);
  });
});

describe("spec 449 AC-8: jsonl-prefix", () => {
  const lines = (n: number): string => Array.from({ length: n }, (_, i) => `{"i":${i}}\n`).join("");
  it("takes the committed prefix and records the incomplete tail", () => {
    const d = tempDir();
    writeFileSync(join(d, "a.jsonl"), `${lines(3)}{"half":`);
    writeFileSync(join(d, "empty.jsonl"), "");
    writeFileSync(join(d, "other.txt"), "no newline");
    const r = runMethod(jsonlPrefix, [d]);
    const out = r.run();
    expect(readFileSync(join(r.stage.setDir, "data/ds/0/a.jsonl"), "utf8")).toBe(lines(3));
    expect(out.incomplete_tails).toEqual([{ path: "data/ds/0/a.jsonl", bytes: 8 }]);
    expect(out.counts.lines).toBe(3);
    expect(out.files.find((f) => f.path.endsWith("empty.jsonl"))).toEqual({ path: "data/ds/0/empty.jsonl", bytes: 0, sha256: sha("") });
    expect(readFileSync(join(r.stage.setDir, "data/ds/0/other.txt"), "utf8")).toBe("no newline");
  });
  it("ignores bytes appended during the copy", () => {
    const d = tempDir();
    const file = join(d, "a.jsonl");
    const body = lines(20_000);
    writeFileSync(file, body);
    let done = false;
    const fs = hooked((name) => { if (name === "read" && !done) { done = true; appendFileSync(file, `${lines(5)}partial`); } });
    const r = runMethod(jsonlPrefix, [d], { fs });
    r.run();
    const staged = readFileSync(join(r.stage.setDir, "data/ds/0/a.jsonl"), "utf8");
    const final = readFileSync(file, "utf8");
    expect(final.startsWith(staged)).toBe(true);
    expect(staged).toBe(body);
    expect(staged.endsWith("\n")).toBe(true);
  });
  it("fails a file truncated during the copy", () => {
    const d = tempDir();
    const file = join(d, "a.jsonl");
    writeFileSync(file, lines(20_000));
    let done = false;
    const fs = hooked((name) => { if (name === "read" && !done) { done = true; truncateSync(file, 10); } });
    const r = runMethod(jsonlPrefix, [d], { fs });
    expect(fail(() => r.run())).toBe("source-changed");
    expect(allFiles(r.stage.setDir)).toEqual([]);
  });
});

describe("spec 449 AC-9: sqlite-online", () => {
  const T = 60_000;
  it("does not begin a snapshot that could pass the scratch limit: the bound counts the write-ahead log (AC-12)", () => {
    const d = tempDir();
    const p = join(d, "app.db");
    const w = new DatabaseSync(p);
    w.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (v BLOB); INSERT INTO t VALUES (zeroblob(300000));");
    // The committed rows are in the log: the main file alone is far below the limit, the snapshot far above it.
    const main = readFileSync(p).length;
    const wal = readFileSync(`${p}-wal`).length;
    expect(main).toBeLessThan(20_000);
    expect(wal).toBeGreaterThan(300_000);
    let created = 0;
    const fs = hooked((name) => { if (name === "createExclusive") created++; });
    const r = runMethod(sqliteOnline, [d], { fs, limits: { max_scratch_bytes: 100_000 } });
    const before = created;
    expect(fail(() => r.run())).toBe("scratch-limit");
    expect(created).toBe(before);
    expect(readdirSync(r.stage.tmpDir)).toEqual([]);
    expect(allFiles(r.stage.setDir)).toEqual([]);
    expect(r.stage.usage().bytes).toBe(0);
    // With room for the bound the same database is snapshotted, and the stage counts its real size.
    const ok = runMethod(sqliteOnline, [d], { limits: { max_scratch_bytes: main + wal } });
    const out = ok.run();
    w.close();
    expect(out.counts.rows).toBe(1);
    expect(out.files[0]!.bytes).toBeGreaterThan(300_000);
    expect(ok.stage.usage().bytes).toBe(out.files[0]!.bytes);
  });
  it("ends the run with staging-write-failed when the file system refuses the snapshot's write (AC-12)", () => {
    const d = tempDir();
    const w = new DatabaseSync(join(d, "app.db"));
    w.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('x')");
    w.close();
    // SQLite's own codes: a full disk and a target it cannot write or open are the staging's; others are the source's.
    expect(vacuumFailure({ errcode: 13, message: "database or disk is full" })).toBe("staging-write-failed");
    expect(vacuumFailure({ errcode: 8, message: "attempt to write a readonly database" })).toBe("staging-write-failed");
    expect(vacuumFailure({ errcode: 14, message: "unable to open database" })).toBe("staging-write-failed");
    expect(vacuumFailure({ errcode: 11, message: "database disk image is malformed" })).toBe("source-denied");
    expect(vacuumFailure({ errcode: 5, message: "database is locked" })).toBe("busy");
    if (process.getuid?.() === 0) return;
    // For real: the target is made unwritable after the stage created it, so the tool's write is refused.
    let tmp = "";
    const fs = hooked((name, args) => {
      if (name === "createExclusive" && String(args[0]).includes("/tmp/t")) tmp = String(args[0]);
      else if (name === "close" && tmp !== "") { chmodSync(tmp, 0o400); tmp = ""; }
    });
    const r = runMethod(sqliteOnline, [d], { fs });
    expect(fail(() => r.run())).toBe("staging-write-failed");
    expect(readdirSync(r.stage.tmpDir)).toEqual([]);
    expect(allFiles(r.stage.setDir)).toEqual([]);
    expect(readdirSync(d)).toEqual(["app.db"]);
  });
  it("holds the committed transaction and none of an open one, as one file with no sidecar", () => {
    const d = tempDir();
    const p = join(d, "app.db");
    const w = new DatabaseSync(p);
    w.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (v TEXT); PRAGMA user_version = 7;");
    w.exec("INSERT INTO t VALUES ('committed')");
    const w2 = new DatabaseSync(p);
    w2.exec("BEGIN; INSERT INTO t VALUES ('open')");
    writeFileSync(join(d, "other.txt"), "plain");
    const r = runMethod(sqliteOnline, [d]);
    const out = r.run();
    w2.exec("ROLLBACK"); w2.close(); w.close();
    expect(out.files.map((f) => f.path)).toEqual(["data/ds/0/app.db", "data/ds/0/other.txt"]);
    expect(out.counts.rows).toBe(1);
    expect(out.schema).toHaveLength(1);
    expect(out.schema![0]).toMatchObject({ path: "data/ds/0/app.db", user_version: 7, tables: [{ name: "t", rows: 1 }] });
    expect(out.schema![0]!.schema_sha256).toBe(sha("CREATE TABLE t (v TEXT)"));
    const snap = new DatabaseSync(join(r.stage.setDir, "data/ds/0/app.db"), { readOnly: true });
    expect(snap.prepare("SELECT v FROM t").all()).toEqual([{ v: "committed" }]);
    snap.close();
    expect(allFiles(r.stage.root).map((f) => f.slice(r.stage.root.length))).toEqual(["/.panelator-recovery-staging", "/set/data/ds/0/app.db", "/set/data/ds/0/other.txt"]);
    expect(out.files[0]!.sha256).toBe(sha(readFileSync(join(r.stage.setDir, "data/ds/0/app.db"))));
  }, T);

  it("under a writer in another process every snapshot is whole", async () => {
    const d = tempDir();
    const p = join(d, "app.db");
    const init = new DatabaseSync(p);
    init.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (v INTEGER)");
    init.close();
    const script = `const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1]); db.exec("PRAGMA busy_timeout = 5000"); let i = 1;
      const loop = () => { for (let k = 0; k < 20; k++) { db.exec("BEGIN IMMEDIATE"); db.exec("INSERT INTO t VALUES (" + i + "), (" + (-i) + ")"); db.exec("COMMIT"); i++; } setImmediate(loop); }; console.log("go"); loop();`;
    const child = spawn(process.execPath, ["-e", script, p], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((res) => child.stdout.once("data", () => res()));
    try {
      let max = 0;
      for (let n = 0; n < 6; n++) {
        const r = runMethod(sqliteOnline, [d], { limits: { file_attempts: 20 } });
        const out = r.run();
        const snap = new DatabaseSync(join(r.stage.setDir, "data/ds/0/app.db"), { readOnly: true });
        const row = snap.prepare("SELECT count(*) AS n, coalesce(sum(v), 0) AS s FROM t").get() as { n: number; s: number };
        expect(snap.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
        snap.close();
        expect(row.n % 2).toBe(0);
        expect(row.s).toBe(0);
        expect(out.counts.rows).toBe(row.n);
        max = Math.max(max, row.n);
        await new Promise((res) => setTimeout(res, 30));
      }
      expect(max).toBeGreaterThan(0);
    } finally { child.kill("SIGKILL"); await new Promise((res) => child.once("close", res)); }
  }, T);

  it("is source-busy when a rollback-journal database is held by BEGIN EXCLUSIVE, leaving no snapshot", () => {
    const d = tempDir();
    const p = join(d, "app.db");
    const w = new DatabaseSync(p);
    w.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('x')");
    const w2 = new DatabaseSync(p);
    w2.exec("BEGIN EXCLUSIVE");
    const r = runMethod(sqliteOnline, [d], { limits: { file_attempts: 2 } });
    expect(fail(() => r.run())).toBe("source-busy");
    w2.exec("ROLLBACK"); w2.close(); w.close();
    expect(allFiles(r.stage.root).map((f) => f.slice(r.stage.root.length))).toEqual(["/.panelator-recovery-staging"]);
  }, T);

  it("never copies the sidecars of a database", () => {
    const d = tempDir();
    const p = join(d, "app.db");
    const w = new DatabaseSync(p);
    w.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('x')");
    expect(existsSync(`${p}-wal`)).toBe(true);
    const r = runMethod(sqliteOnline, [d]);
    const out = r.run();
    w.close();
    expect(out.files.map((f) => f.path)).toEqual(["data/ds/0/app.db"]);
  }, T);
});
