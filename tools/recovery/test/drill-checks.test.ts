// Spec 465 AC-7, AC-8, AC-10 (and the reader of T1): the checks on sets built by hand, whose manifest agrees with the
// damaged file, because a set that fails its digests never reaches a check.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs } from "../src/capture-fs.ts";
import { jsonlCheck, referenceCheck, sqliteCheck } from "../src/drill-checks.ts";
import type { CheckContext } from "../src/drill.ts";
import type { ManifestDataset } from "../src/manifest.ts";
import { readRestoredDatabase } from "../src/method-sqlite-online.ts";
import { cleanTemp, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");

function tree(dir: string, out: Record<string, string> = {}, rel = ""): Record<string, string> {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) tree(p, out, `${rel}${n}/`); else out[`${rel}${n}`] = sha(readFileSync(p));
  }
  return out;
}

function ctxOf(set: string, dataset: ManifestDataset): CheckContext {
  return { fs: realCaptureFs, set, dataset, manifest: {} as never, scratch: tempDir() };
}

function dbSet(setup: (db: DatabaseSync) => void, wal = false): { set: string; dataset: ManifestDataset; path: string } {
  const set = tempDir();
  const dir = join(set, "data", "alpha-db", "0");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "x.sqlite");
  const db = new DatabaseSync(path);
  if (wal) db.exec("PRAGMA journal_mode=WAL");
  db.exec("PRAGMA foreign_keys=OFF; CREATE TABLE parent(id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE child(id INTEGER PRIMARY KEY, p INTEGER REFERENCES parent(id)); INSERT INTO parent VALUES (1,'a'),(2,'b'); INSERT INTO child VALUES (1,1),(2,2); PRAGMA user_version=1;");
  setup(db);
  db.close();
  const rel = "data/alpha-db/0/x.sqlite";
  const info = readRestoredDatabase(path)!;
  const bytes = readFileSync(path);
  return {
    set, path,
    dataset: { id: "alpha-db", snapshot: "sqlite-online", privacy: "internal", priority: "standard", counts: { files: 1, bytes: bytes.length }, files: [{ path: rel, bytes: bytes.length, sha256: sha(bytes) }], incomplete_tails: [], skipped: { links: 0, others: 0 },
      schema: [{ path: rel, user_version: info.user_version, schema_sha256: info.schema_sha256, tables: info.tables }] },
  };
}

describe("spec 465 AC-7: sqliteCheck and the reader", () => {
  it("passes a good database, in rollback-journal and in WAL mode, and changes nothing", () => {
    for (const wal of [false, true]) {
      const s = dbSet(() => {}, wal);
      const before = tree(s.set);
      expect(sqliteCheck().applies(s.dataset)).toBe(true);
      expect(sqliteCheck().applies({ ...s.dataset, snapshot: "file-copy" })).toBe(false);
      expect(sqliteCheck().run(ctxOf(s.set, s.dataset))).toEqual({ status: "passed", codes: [] });
      expect(tree(s.set)).toEqual(before);
    }
  });
  const fails = (s: ReturnType<typeof dbSet>, code: string): void => {
    const before = tree(s.set);
    const r = sqliteCheck().run(ctxOf(s.set, s.dataset));
    expect(r).toEqual({ status: "failed", codes: [code] });
    expect(tree(s.set)).toEqual(before);
  };
  it("fails an overwritten page", () => {
    const s = dbSet((db) => db.exec("CREATE INDEX i ON child(p)"));
    const b = readFileSync(s.path);
    for (let i = 4096; i < 4096 + 400 && i < b.length; i++) b[i] = 0xff;
    writeFileSync(s.path, b);
    fails(s, "sqlite-corrupt");
  });
  it("fails a file that is not a database", () => {
    const s = dbSet(() => {});
    writeFileSync(s.path, "not a database at all, not at all, not at all");
    fails(s, "sqlite-corrupt");
    expect(readRestoredDatabase(join(s.set, "missing"))).toBeNull();
  });
  it("fails a row that breaks a foreign key", () => {
    fails(dbSet((db) => db.exec("INSERT INTO child VALUES (3, 99)")), "sqlite-relations");
  });
  it("fails a changed user_version", () => {
    const s = dbSet(() => {});
    const db = new DatabaseSync(s.path); db.exec("PRAGMA user_version=2"); db.close();
    fails(s, "schema-mismatch");
  });
  it("fails a changed schema", () => {
    const s = dbSet(() => {});
    const db = new DatabaseSync(s.path); db.exec("CREATE TABLE extra(a)"); db.close();
    const codes = (sqliteCheck().run(ctxOf(s.set, s.dataset)) as { codes: string[] }).codes;
    expect(codes).toContain("schema-mismatch");
  });
  it("fails a deleted row", () => {
    const s = dbSet(() => {});
    const db = new DatabaseSync(s.path); db.exec("DELETE FROM child WHERE id = 2"); db.close();
    fails(s, "count-mismatch");
  });
});

function jsonlSet(files: Record<string, string>, lines?: number): { set: string; dataset: ManifestDataset } {
  const set = tempDir();
  const list: ManifestDataset["files"] = [];
  let total = 0;
  for (const [name, text] of Object.entries(files)) {
    const rel = `data/alpha-log/0/${name}`;
    mkdirSync(join(set, "data/alpha-log/0"), { recursive: true });
    writeFileSync(join(set, rel), text);
    list.push({ path: rel, bytes: Buffer.byteLength(text), sha256: sha(text) });
    total += text.split("\n").length - 1;
  }
  return { set, dataset: { id: "alpha-log", snapshot: "jsonl-prefix", privacy: "internal", priority: "standard", counts: { files: list.length, bytes: 0, lines: lines ?? total }, schema: null, files: list, incomplete_tails: [], skipped: { links: 0, others: 0 } } };
}
const run = (s: { set: string; dataset: ManifestDataset }, order: Record<string, string> = {}): unknown => jsonlCheck(order).run(ctxOf(s.set, s.dataset));
const L = (...o: unknown[]): string => o.map((x) => `${JSON.stringify(x)}\n`).join("");

describe("spec 465 AC-8: jsonlCheck", () => {
  it("passes complete lines in order and applies to jsonl-prefix only", () => {
    const s = jsonlSet({ "a.jsonl": L({ n: 1 }, { n: 2 }, { n: 2 }), "b.jsonl": L({ n: 1 }) }, 4);
    expect(run(s, { "alpha-log": "n" })).toEqual({ status: "passed", codes: [] });
    expect(jsonlCheck({}).applies(s.dataset)).toBe(true);
    expect(jsonlCheck({}).applies({ ...s.dataset, snapshot: "file-copy" })).toBe(false);
  });
  it("fails an incomplete tail, a line that is not an object and a line count that differs", () => {
    expect(run(jsonlSet({ "a.jsonl": `${L({ n: 1 })}{"n":` }, 1))).toEqual({ status: "failed", codes: ["tail-incomplete"] });
    expect(run(jsonlSet({ "a.jsonl": "[1]\n3\nnot json\n" }))).toEqual({ status: "failed", codes: ["line-invalid"] });
    expect(run(jsonlSet({ "a.jsonl": L({ n: 1 }) }, 5))).toEqual({ status: "failed", codes: ["count-mismatch"] });
  });
  it("fails a field that is missing or out of order, numbers as numbers and strings by code unit", () => {
    const o = { "alpha-log": "n" };
    expect(run(jsonlSet({ "a.jsonl": L({ n: 2 }, { n: 10 }) }), o)).toEqual({ status: "passed", codes: [] });
    expect(run(jsonlSet({ "a.jsonl": L({ n: 10 }, { n: 9 }) }), o)).toEqual({ status: "failed", codes: ["order-broken"] });
    expect(run(jsonlSet({ "a.jsonl": L({ n: 1 }, { m: 2 }) }), o)).toEqual({ status: "failed", codes: ["order-broken"] });
    expect(run(jsonlSet({ "a.jsonl": L({ n: "B" }, { n: "a" }) }), o)).toEqual({ status: "passed", codes: [] });
    expect(run(jsonlSet({ "a.jsonl": L({ n: "a" }, { n: "B" }) }), o)).toEqual({ status: "failed", codes: ["order-broken"] });
    // order is judged within a file, and only for a dataset the map names
    expect(run(jsonlSet({ "a.jsonl": L({ n: 5 }), "b.jsonl": L({ n: 1 }) }), o)).toEqual({ status: "passed", codes: [] });
    expect(run(jsonlSet({ "a.jsonl": L({ n: 10 }, { n: 9 }) }), { other: "n" })).toEqual({ status: "passed", codes: [] });
  });
  it("reads in bounded chunks: a long file whose lines cross chunk boundaries", () => {
    const rows = Array.from({ length: 6000 }, (_, i) => ({ n: i, pad: "x".repeat(30) }));
    expect(run(jsonlSet({ "a.jsonl": L(...rows) }), { "alpha-log": "n" })).toEqual({ status: "passed", codes: [] });
  });
});

describe("spec 465 AC-10: referenceCheck", () => {
  const ds = (): ManifestDataset => ({ id: "alpha-reg", snapshot: "file-copy", privacy: "private", priority: "standard", counts: { files: 1, bytes: 1 }, schema: null, files: [{ path: "data/alpha-reg/0/a.bin", bytes: 1, sha256: sha("A") }], incomplete_tails: [], skipped: { links: 0, others: 0 } });
  it("passes references to files of the dataset, fails a missing one and one it cannot read", async () => {
    const ctx = ctxOf(tempDir(), ds());
    expect(referenceCheck({ dataset: "alpha-reg", read: () => [] }).applies(ds())).toBe(true);
    expect(referenceCheck({ dataset: "other", read: () => [] }).applies(ds())).toBe(false);
    expect(await referenceCheck({ dataset: "alpha-reg", read: () => [{ sha256: sha("A") }] }).run(ctx)).toEqual({ status: "passed", codes: [] });
    expect(await referenceCheck({ dataset: "alpha-reg", read: () => [{ sha256: sha("A") }, { sha256: sha("B") }] }).run(ctx)).toEqual({ status: "failed", codes: ["reference-missing"] });
    expect(await referenceCheck({ dataset: "alpha-reg", read: () => null }).run(ctx)).toEqual({ status: "failed", codes: ["references-unreadable"] });
  });
});
