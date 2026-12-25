// Test-only (spec 449 AC-17): a second `Repository`, which keeps each stored set as a directory under its location and
// needs no key. No source file imports it.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Outcome, PlainResult, PointsResult, Repository, StoreResult, VersionResult } from "../src/repository.ts";

export interface RefRepo extends Repository {
  /** Outcomes the next stores end with, before a normal one; a store that ends so leaves no point. */
  failNext: Outcome[];
  calls: string[];
  stores: Array<{ run: string; checkpoint: string }>;
}

export function referenceRepository(location: string): RefRepo {
  const dir = join(location, "points");
  const initialized = (): boolean => existsSync(join(location, "reference-repository"));
  const r: RefRepo = {
    kind: "reference", location, failNext: [], calls: [], stores: [],
    version(): VersionResult { r.calls.push("version"); return { outcome: "ok", version: "reference-1" }; },
    init(): PlainResult {
      r.calls.push("init");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(location, "reference-repository"), "1");
      return { outcome: "ok" };
    },
    store(setDir, tag): StoreResult {
      r.calls.push("store");
      if (!initialized()) return { outcome: "no-repository" };
      const f = r.failNext.shift();
      if (f !== undefined) return { outcome: f as Exclude<Outcome, "ok"> };
      r.stores.push(tag);
      const id = createHash("sha256").update(`${tag.run}|${tag.checkpoint}`).digest("hex");
      const p = join(dir, id);
      mkdirSync(p, { recursive: true });
      cpSync(setDir, join(p, "set"), { recursive: true });
      writeFileSync(join(p, "meta.json"), JSON.stringify(tag));
      let bytes = 0;
      const sum = (d: string): void => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? sum(join(d, e.name)) : (bytes += readFileSync(join(d, e.name)).length); };
      sum(setDir);
      return { outcome: "ok", point: id, bytes_processed: bytes, bytes_added: bytes };
    },
    points(): PointsResult {
      r.calls.push("points");
      if (!initialized()) return { outcome: "no-repository" };
      const points = readdirSync(dir).map((id) => ({ id, ...(JSON.parse(readFileSync(join(dir, id, "meta.json"), "utf8")) as { run: string; checkpoint: string }) }));
      points.sort((a, b) => (a.checkpoint < b.checkpoint ? -1 : a.checkpoint > b.checkpoint ? 1 : a.id < b.id ? -1 : 1));
      return { outcome: "ok", points, foreign: 0 };
    },
    verify(): PlainResult { r.calls.push("verify"); return initialized() ? { outcome: "ok" } : { outcome: "no-repository" }; },
    restore(point, target): PlainResult {
      r.calls.push("restore");
      if (!initialized()) return { outcome: "no-repository" };
      const p = join(dir, point, "set");
      if (!existsSync(p)) return { outcome: "failed" };
      mkdirSync(target, { recursive: true });
      cpSync(p, target, { recursive: true });
      return { outcome: "ok" };
    },
    clearStaleLocks(): PlainResult { r.calls.push("clearStaleLocks"); return { outcome: "ok" }; },
  };
  return r;
}
