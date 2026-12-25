// The Restic adapter (spec 449 AC-4): a `Repository` over a `KeyedRunner`. It runs the tool only through the runner, so
// it holds no key and starts nothing itself. It has no operation that performs removal of a point or of repository data.
import { keyedOutcome, type KeyedResult, type KeyedRunOptions, type KeyedRunner } from "./key-binding.ts";
import {
  checkLocation, type Failure, type Outcome, type PlainResult, type PointInfo, type PointsResult, type Repository, type StoreResult, type VersionResult,
} from "./repository.ts";

export const RESTIC_VERSION = "0.20.0";

const compact = (iso: string): string => iso.replace(/[-:]/g, "");
const expand = (c: string): string | null => {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(c);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

export function resticRepository(runner: KeyedRunner, location: string): Repository {
  if (checkLocation(location) !== null) throw new Error("repository location refused");
  let checked = false;
  let incompatible = false;

  /** The outcome of a run, and its result when it was `ok`. */
  const exec = (args: string[], options?: KeyedRunOptions): { outcome: Outcome; result: KeyedResult } => {
    const result = runner.run(["--no-cache", "--repo", location, ...args], options);
    const k = keyedOutcome(result);
    if (k !== "failed") return { outcome: k, result };
    const outcome: Outcome = result.code === 10 ? "no-repository" : result.code === 11 ? "locked" : result.code === 12 ? "wrong-key" : "failed";
    return { outcome, result };
  };
  const parseVersion = (out: string): string | null => /^restic (\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null;

  /** Null when the tool may be used; otherwise the failure to return. */
  const gate = (): Failure | null => {
    if (incompatible) return { outcome: "incompatible-version" };
    if (checked) return null;
    const r = exec(["version"]);
    if (r.outcome !== "ok") return { outcome: r.outcome };
    const v = parseVersion(r.result.stdout);
    if (v === null) return { outcome: "bad-output" };
    checked = true;
    if (v !== RESTIC_VERSION) { incompatible = true; return { outcome: "incompatible-version" }; }
    return null;
  };
  const plain = (args: string[]): PlainResult => {
    const g = gate();
    if (g) return g;
    const r = exec(args);
    return r.outcome === "ok" ? { outcome: "ok" } : { outcome: r.outcome };
  };

  return {
    kind: "restic",
    location,
    version(): VersionResult {
      if (incompatible) return { outcome: "incompatible-version" };
      const r = exec(["version"]);
      if (r.outcome !== "ok") return { outcome: r.outcome };
      const v = parseVersion(r.result.stdout);
      if (v === null) return { outcome: "bad-output" };
      if (v !== RESTIC_VERSION) { checked = true; incompatible = true; }
      return { outcome: "ok", version: v };
    },
    init: () => plain(["init"]),
    store(setDir, tag): StoreResult {
      const g = gate();
      if (g) return g;
      const r = exec(["backup", "--json", "--quiet", "--host", "panelator", "--tag", `panelator-run:${tag.run}`, "--tag", `panelator-checkpoint:${compact(tag.checkpoint)}`, "."], { cwd: setDir });
      if (r.outcome !== "ok") return { outcome: r.outcome };
      for (const line of r.result.stdout.split("\n")) {
        if (!line.startsWith("{")) continue;
        let j: unknown;
        try { j = JSON.parse(line); } catch { continue; }
        if (isObj(j) && j.message_type === "summary") {
          if (typeof j.snapshot_id === "string" && /^[0-9a-f]{8,64}$/.test(j.snapshot_id) && count(j.total_bytes_processed) && count(j.data_added)) {
            return { outcome: "ok", point: j.snapshot_id, bytes_processed: j.total_bytes_processed, bytes_added: j.data_added };
          }
          return { outcome: "bad-output" };
        }
      }
      return { outcome: "bad-output" };
    },
    points(): PointsResult {
      const g = gate();
      if (g) return g;
      const r = exec(["snapshots", "--json"]);
      if (r.outcome !== "ok") return { outcome: r.outcome };
      let j: unknown;
      try { j = JSON.parse(r.result.stdout); } catch { return { outcome: "bad-output" }; }
      if (!Array.isArray(j)) return { outcome: "bad-output" };
      const points: PointInfo[] = [];
      let foreign = 0;
      for (const e of j as unknown[]) {
        if (!isObj(e) || typeof e.id !== "string") return { outcome: "bad-output" };
        const tags = Array.isArray(e.tags) ? (e.tags as unknown[]).filter((t): t is string => typeof t === "string") : [];
        const run = tags.find((t) => t.startsWith("panelator-run:"))?.slice("panelator-run:".length);
        const cp = tags.find((t) => t.startsWith("panelator-checkpoint:"))?.slice("panelator-checkpoint:".length);
        const checkpoint = cp === undefined ? null : expand(cp);
        if (run === undefined || !/^[A-Za-z0-9_-]+$/.test(run) || checkpoint === null) { foreign++; continue; }
        points.push({ id: e.id, run, checkpoint });
      }
      points.sort((a, b) => (a.checkpoint < b.checkpoint ? -1 : a.checkpoint > b.checkpoint ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { outcome: "ok", points, foreign };
    },
    verify: (o) => plain(o.readData ? ["check", "--read-data"] : ["check"]),
    restore: (point, target) => plain(["restore", point, "--target", target]),
    clearStaleLocks: () => plain(["unlock"]),
  };
}
