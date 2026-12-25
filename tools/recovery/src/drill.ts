// The restore drill (spec 465): a library that nothing runs. Given a repository, a catalog, a policy and an empty work
// directory, it checks the repository, restores the newest recovery point (an older one when that fails), checks the
// restored set beyond its digests, measures what it recovered and removes everything it restored. It refuses every
// request that is not marked synthetic, and it keeps no file: the record is the value it returns.
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { CaptureFs } from "./capture-fs.ts";
import { restoreSet } from "./capture.ts";
import type { Catalog } from "./catalog.ts";
import { emptyCoverage, DRILL_FORMAT, type DrillAttempt, type DrillCheckRow, type DrillGap, type DrillKind, type DrillLoss, type DrillRecord, type DrillRow, type DrillTiming, type RowState } from "./drill-record.ts";
import { iso, parseManifest, type Manifest, type ManifestDataset } from "./manifest.ts";
import type { Policy } from "./policy.ts";
import type { Repository } from "./repository.ts";

export interface CheckContext { fs: CaptureFs; set: string; dataset: ManifestDataset; manifest: Manifest; scratch: string }
export interface CheckResult { status: "passed" | "failed"; codes: string[] }
export interface Check {
  name: string;
  applies(dataset: ManifestDataset): boolean;
  run(ctx: CheckContext): CheckResult | Promise<CheckResult>;
}

export interface DrillDeps { fs: CaptureFs; repository: Repository; now: () => number; checks: Check[] }
export interface DrillRequest {
  kind: DrillKind;
  evidence: "synthetic";
  catalog: Catalog;
  policy: Policy;
  work: string;
  max_fallback: number;
  sample: { count: number; seed: string } | null;
}
export type DrillResult = DrillRecord | { outcome: "refused"; codes: string[] };

const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const errCode = (e: unknown): string => (typeof e === "object" && e !== null && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : "");
const within = (outer: string, inner: string): boolean => inner === outer || inner.startsWith(outer.endsWith("/") ? outer : `${outer}/`);

/** The first `count` dataset ids ordered by the SHA-256 of `<seed>\n<id>` (spec 465 AC-6). */
export function selectSample(ids: string[], count: number, seed: string): string[] {
  const key = (id: string): string => createHash("sha256").update(`${seed}\n${id}`).digest("hex");
  return ids.map((id) => ({ id, k: key(id) })).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0)).slice(0, count).map((x) => x.id);
}

function refusals(deps: DrillDeps, r: DrillRequest): string[] {
  const codes: string[] = [];
  const q = r as unknown as Record<string, unknown>;
  if (q.evidence !== "synthetic") codes.push("evidence-not-synthetic");
  const kindOk = q.kind === "sample" || q.kind === "full";
  if (!kindOk) codes.push("kind-invalid");
  const s = q.sample as { count?: unknown; seed?: unknown } | null | undefined;
  const sampleOk = s !== null && s !== undefined && typeof s === "object" && Number.isInteger(s.count) && (s.count as number) >= 1 && typeof s.seed === "string" && s.seed !== "";
  if ((q.kind === "sample" && !sampleOk) || (q.kind === "full" && s !== null)) codes.push("sample-invalid");
  if (!(Number.isInteger(q.max_fallback) && (q.max_fallback as number) >= 0 && (q.max_fallback as number) <= 8)) codes.push("fallback-invalid");
  if (!workOk(deps, q.work)) codes.push("work-invalid");
  const names = deps.checks.map((c) => c.name);
  if (new Set(names).size !== names.length || names.some((n) => typeof n !== "string" || !NAME.test(n))) codes.push("check-invalid");
  return codes;
}

function workOk(deps: DrillDeps, work: unknown): work is string {
  if (typeof work !== "string" || !work.startsWith("/") || work.includes("\0") || work.split("/").some((s) => s === "." || s === "..")) return false;
  const loc = deps.repository.location;
  if (typeof loc === "string" && (within(work, loc) || within(loc, work))) return false;
  try {
    const st = deps.fs.lstat(work);
    if (st.kind !== "dir" || deps.fs.readdir(work).length > 0) return false;
  } catch (e) {
    if (errCode(e) !== "ENOENT") return false;
  }
  return true;
}

/** Removes every file and directory under `dir` without following a link; `dir` itself stays. Answers whether all went. */
function clear(fs: CaptureFs, dir: string): boolean {
  let ok = true;
  let names: string[];
  try { names = fs.readdir(dir); } catch { return false; }
  for (const n of names) {
    const p = join(dir, n);
    try {
      if (fs.lstat(p).kind === "dir") { if (!clear(fs, p)) ok = false; fs.rmdir(p); } else fs.unlink(p);
    } catch { ok = false; }
  }
  return ok;
}

export async function runDrill(deps: DrillDeps, request: DrillRequest): Promise<DrillResult> {
  const refused = refusals(deps, request);
  if (refused.length > 0) return { outcome: "refused", codes: refused };

  const { fs, repository, checks } = deps;
  const { catalog, policy, work, kind } = request;
  const startMs = deps.now();
  const phases = { verify: 0, restore: 0, checks: 0 };
  const timed = async <T>(phase: keyof typeof phases, f: () => T | Promise<T>): Promise<T> => {
    const a = deps.now();
    try { return await f(); } finally { phases[phase] = deps.now() - a; }
  };

  const gaps = new Map<string, number>();
  const gap = (code: string, n = 1): void => { gaps.set(code, (gaps.get(code) ?? 0) + n); };
  const attempts: DrillAttempt[] = [];
  let integrity = "ok";
  let manifest = null as Manifest | null;
  let setDir = null as string | null;
  let usedRank = null as number | null;
  const ran = new Map<string, DrillCheckRow[]>();
  const applied = new Map<string, Set<string>>();
  let selected = new Set<string>();

  const KEY = ["key-unavailable", "wrong-key"];
  let ended = false;
  // An absent work directory is made here (0700); the one that cannot be made is refused before the repository is used.
  try { fs.lstat(work); } catch { try { fs.mkdir(work); } catch { return { outcome: "refused", codes: ["work-invalid"] }; } }

  const v = await timed("verify", () => repository.verify({ readData: kind === "full" }));
  if (v.outcome !== "ok") {
    integrity = v.outcome;
    gap(v.outcome);
    gap("repository-unhealthy");
    if (KEY.includes(v.outcome)) ended = true;
  }

  if (!ended) {
    await timed("restore", async () => {
      const p = repository.points();
      if (p.outcome !== "ok") { gap(p.outcome); if (!KEY.includes(p.outcome)) gap("repository-unhealthy"); return; }
      if (p.points.length === 0) { gap("no-points"); return; }
      const ordered = [...p.points].sort((a, b) => (a.checkpoint < b.checkpoint ? 1 : a.checkpoint > b.checkpoint ? -1 : a.id < b.id ? 1 : -1));
      for (let rank = 0; rank < ordered.length && rank <= request.max_fallback; rank++) {
        const target = join(work, `attempt-${rank}`);
        const res = restoreSet({ fs, repository }, ordered[rank]!.id, target);
        let outcome: string = res.outcome;
        let codes: Record<string, number> = {};
        if (res.outcome === "invalid") codes = { ...res.codes };
        else if (res.outcome === "refused") for (const c of res.reasons) codes[c] = 1;
        let parsed: Manifest | null = null;
        if (res.outcome === "verified") {
          try { parsed = parseManifest(Buffer.from(fs.readFile(join(target, "manifest.json"))).toString("utf8")); } catch { parsed = null; }
          if (parsed === null) { outcome = "invalid"; codes = { "manifest-invalid": 1 }; }
          else {
            if (parsed.plan.catalog_version !== (catalog as { version: number }).version) codes["catalog-mismatch"] = 1;
            if (parsed.plan.policy_version !== (policy as { version: number }).version) codes["policy-mismatch"] = 1;
            if (Object.keys(codes).length > 0) outcome = "invalid";
          }
        }
        attempts.push({ rank, outcome, codes });
        if (outcome === "verified") { manifest = parsed; setDir = target; usedRank = rank; return; }
        if (Object.keys(codes).length === 0) gap(outcome); else for (const [c, n] of Object.entries(codes)) gap(c, n);
        if (KEY.includes(outcome)) return;
      }
    });
  }

  if (manifest !== null && setDir !== null) {
    const m = manifest;
    const dir = setDir;
    for (const d of m.datasets) {
      const set = new Set<string>();
      for (const c of checks) { try { if (c.applies(d)) set.add(c.name); } catch { /* a check that cannot say does not apply */ } }
      applied.set(d.id, set);
    }
    const ids = m.datasets.map((d) => d.id);
    selected = new Set(kind === "full" ? ids : selectSample(ids, request.sample!.count, request.sample!.seed));
    let n = 0;
    await timed("checks", async () => {
      for (const c of checks) {
        for (const d of m.datasets) {
          if (!selected.has(d.id) || !applied.get(d.id)!.has(c.name)) continue;
          const scratch = join(work, `check-${n++}`);
          let res: CheckResult;
          try {
            fs.mkdir(scratch);
            const out = await c.run({ fs, set: dir, dataset: d, manifest: m, scratch });
            const ok = out !== null && typeof out === "object" && (out.status === "passed" || out.status === "failed") && Array.isArray(out.codes) && out.codes.every((x) => typeof x === "string" && NAME.test(x));
            res = ok ? { status: out.status, codes: [...out.codes] } : { status: "failed", codes: ["check-threw"] };
          } catch { res = { status: "failed", codes: ["check-threw"] }; }
          if (res.status === "failed" && res.codes.length === 0) res.codes = ["check-failed"];
          if (res.status === "failed") for (const code of res.codes) gap(code);
          (ran.get(d.id) ?? ran.set(d.id, []).get(d.id)!).push({ name: c.name, status: res.status, codes: res.codes });
        }
      }
    });
  }
  const endMs = deps.now();

  const rows: DrillRow[] = [];
  const coverage = emptyCoverage();
  for (const c of catalog.datasets) {
    if (c.treatment !== "protect") continue;
    const inSet = manifest !== null && manifest.datasets.some((d) => d.id === c.id);
    const checksRun = ran.get(c.id) ?? [];
    let state: RowState;
    if (manifest === null) state = "not-restored";
    else if (!inSet) { state = "not-in-set"; gap("dataset-not-in-set"); }
    else if (checksRun.some((x) => x.status === "failed")) state = "check-failed";
    else if (checksRun.length > 0 && checksRun.length === applied.get(c.id)!.size) state = "restore-verified";
    else { state = "digest-verified"; gap("dataset-unchecked"); }
    coverage[state]++;
    rows.push({ id: c.id, priority: c.priority ?? "undecided", state, checks: checksRun });
  }

  const loss: DrillLoss[] = [];
  let rto: number | null = null;
  if (manifest !== null) {
    const have = new Set(manifest.datasets.map((d) => d.priority));
    const cp = Date.parse(manifest.checkpoint);
    for (const [name, pr] of Object.entries(policy.priorities)) {
      if (!have.has(name)) continue;
      const window_s = Math.floor((startMs - cp) / 1000);
      loss.push({ priority: name, window_s, rpo_s: pr.rpo_s, met: window_s <= pr.rpo_s });
      if (pr.rto_s !== null && (rto === null || pr.rto_s < rto)) rto = pr.rto_s;
    }
  }
  const secs = (ms: number): number => Math.floor(ms / 1000);
  const total_s = secs(endMs - startMs);
  const timing: DrillTiming = { verify_s: secs(phases.verify), restore_s: secs(phases.restore), checks_s: secs(phases.checks), total_s, rto_s: rto, met: manifest !== null && rto !== null ? total_s <= rto : null };

  // Everything created under `work` goes, through the given file system, links unfollowed.
  const cleared = clear(fs, work);
  if (!cleared) gap("scratch-left");

  const outcome = usedRank === null ? "failed" : usedRank === 0 ? "verified" : "fallback";
  const gapList: DrillGap[] = [...gaps].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([code, count]) => ({ code, count }));
  return {
    format: DRILL_FORMAT, version: 1, kind, evidence: "synthetic", at: iso(startMs), outcome, integrity, attempts, used_rank: usedRank,
    checkpoint: manifest === null ? null : manifest.checkpoint, loss, timing, datasets: rows, coverage, gaps: gapList, scratch: cleared ? "removed" : "left",
  };
}
