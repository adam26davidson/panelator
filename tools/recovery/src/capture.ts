// The capture (spec 449 AC-6, AC-10 to AC-16): one run that snapshots the datasets a plan and an allow list name, writes
// a private manifest, stores the set in a repository and records the run. It is a library: nothing calls it, and it
// reaches the file system only through the `CaptureFs` it is given and the tool only through the `Repository`.
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { CaptureFs } from "./capture-fs.ts";
import { MANIFEST_FORMAT, iso, manifestText, parseManifest, type Manifest, type ManifestDataset } from "./manifest.ts";
import { DatasetError, type Method } from "./method.ts";
import type { Outcome, Repository } from "./repository.ts";
import { RUN_FORMAT, type RunLine, type RunOutcome } from "./schedule.ts";
import { MARKER, RunError, createStage, type Limits, type Stage } from "./stage.ts";


export type Headroom = { decision: "proceed" | "defer"; reasons: string[]; next_check_at: string | null };

export interface CaptureRequest { plan: unknown; allow: string[]; staging: string; state: string; limits: Limits }
export interface CaptureDeps {
  fs: CaptureFs;
  repository: Repository;
  methods: Record<string, Method>;
  now(): number;
  /** Thirty-two lowercase hexadecimal characters. */
  randomId(): string;
  headroom(): Headroom;
  isAlive(pid: number): boolean;
}

export type RefusalCode =
  | "plan-invalid" | "evidence-not-fresh" | "nothing-allowed" | "not-in-plan" | "dependency-not-allowed" | "secret-dataset" | "method-unavailable"
  | "contract-mismatch" | "path-invalid" | "path-overlap" | "path-is-link" | "limits-invalid";

export type RunResult = Omit<RunLine, "dataset_ids">;
export type CaptureResult = { outcome: "refused"; reasons: RefusalCode[] } | { outcome: "overlap" } | RunResult;

interface PlanCapture {
  dataset: string; sources: string[]; excludes: string[]; privacy: string; priority: string; snapshot: string;
  contract: { consistency: string; incomplete_tail: string }; depends_on: string[];
}
interface Plan { policy_version: number; catalog_version: number; generated_at: string; evidence: { status: string }; captures: PlanCapture[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const pos = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const inside = (a: string, b: string): boolean => a === b || a.startsWith(b.endsWith("/") ? b : `${b}/`);
const absOk = (p: unknown): p is string => typeof p === "string" && p.startsWith("/") && !p.includes("\0") && !p.split("/").some((s) => s === "." || s === "..");
const errCode = (e: unknown): string => (isObj(e) && typeof e.code === "string" ? e.code : "");

function parsePlan(raw: unknown): Plan | null {
  if (!isObj(raw) || raw.format !== "panelator-recovery-capture-plan" || raw.version !== 1 || raw.authorizes !== "nothing") return null;
  if (typeof raw.policy_version !== "number" || typeof raw.catalog_version !== "number" || typeof raw.generated_at !== "string") return null;
  if (!isObj(raw.evidence) || typeof raw.evidence.status !== "string" || !Array.isArray(raw.captures)) return null;
  for (const c of raw.captures as unknown[]) {
    if (!isObj(c) || typeof c.dataset !== "string" || !strs(c.sources) || !strs(c.excludes) || typeof c.privacy !== "string" || typeof c.priority !== "string") return null;
    if (typeof c.snapshot !== "string" || !isObj(c.contract) || typeof c.contract.consistency !== "string" || typeof c.contract.incomplete_tail !== "string" || !strs(c.depends_on)) return null;
  }
  return raw as unknown as Plan;
}

const LIMIT_KEYS = ["max_scratch_bytes", "max_scratch_inodes", "max_entries", "max_depth", "file_attempts", "store_attempts"] as const;
const limitsOk = (l: unknown): l is Limits => isObj(l) && Object.keys(l).length === LIMIT_KEYS.length && LIMIT_KEYS.every((k) => pos(l[k]));

function refusals(req: CaptureRequest, deps: CaptureDeps): { reasons: RefusalCode[]; plan: Plan | null; allowed: PlanCapture[] } {
  const r = new Set<RefusalCode>();
  const plan = parsePlan(req.plan);
  if (plan === null) r.add("plan-invalid");
  if (!limitsOk(req.limits)) r.add("limits-invalid");
  let allowed: PlanCapture[] = [];
  if (plan !== null) {
    if (plan.evidence.status !== "fresh") r.add("evidence-not-fresh");
    if (!Array.isArray(req.allow) || req.allow.length === 0) r.add("nothing-allowed");
    const allow = new Set(Array.isArray(req.allow) ? req.allow : []);
    const ids = new Set(plan.captures.map((c) => c.dataset));
    if ([...allow].some((a) => !ids.has(a))) r.add("not-in-plan");
    allowed = plan.captures.filter((c) => allow.has(c.dataset));
    for (const c of allowed) {
      if (c.depends_on.some((d) => ids.has(d) && !allow.has(d))) r.add("dependency-not-allowed");
      if (c.privacy === "secret") r.add("secret-dataset");
      const m = Object.hasOwn(deps.methods, c.snapshot) ? deps.methods[c.snapshot] : undefined;
      if (m === undefined) r.add("method-unavailable");
      else if (m.consistency !== c.contract.consistency || m.incomplete_tail !== c.contract.incomplete_tail) r.add("contract-mismatch");
    }
  }
  const sources = allowed.flatMap((c) => [...c.sources, ...c.excludes]);
  const loc = deps.repository.location;
  let pathsOk = absOk(req.staging) && absOk(req.state) && sources.every(absOk);
  if (!pathsOk) r.add("path-invalid");
  pathsOk = pathsOk && absOk(loc);
  if (pathsOk) {
    const own = [req.staging, req.state, loc];
    let overlap = false;
    for (let i = 0; i < own.length; i++) for (let j = 0; j < own.length; j++) if (i !== j && inside(own[i]!, own[j]!)) overlap = true;
    for (const s of sources) for (const o of own) if (inside(o, s) || inside(s, o)) overlap = true;
    if (overlap) r.add("path-overlap");
    // A path inside a source is not looked at.
    for (const p of overlap ? [] : [req.staging, req.state]) {
      let ok = false;
      try { ok = deps.fs.lstat(p).kind === "dir"; } catch { ok = false; }
      if (!ok) r.add("path-is-link");
    }
  }
  const order: RefusalCode[] = ["plan-invalid", "evidence-not-fresh", "nothing-allowed", "not-in-plan", "dependency-not-allowed", "secret-dataset", "method-unavailable", "contract-mismatch", "path-invalid", "path-overlap", "path-is-link", "limits-invalid"];
  return { reasons: order.filter((c) => r.has(c)), plan, allowed };
}

const RUN_RE = /^run-[0-9a-f]{32}$/;

/** Removes a staging directory of the form `<staging>/run-<32 hex>` that holds the marker, and nothing else. */
function removeStaging(fs: CaptureFs, staging: string, run: string): void {
  if (!RUN_RE.test(run)) return;
  const root = join(staging, run);
  try { if (fs.lstat(join(root, MARKER)).kind !== "file") return; } catch { return; }
  const rm = (p: string): void => {
    const st = fs.lstat(p);
    if (st.kind === "dir") { for (const n of fs.readdir(p)) rm(join(p, n)); fs.rmdir(p); } else fs.unlink(p);
  };
  rm(root);
}

const LOCK = "lock";
const LOG = "runs.jsonl";

interface LockInfo { run: string; pid: number; started_at: string }

function readLock(fs: CaptureFs, dir: string): LockInfo | null {
  try {
    const j: unknown = JSON.parse(Buffer.from(fs.readFile(join(dir, "info.json"))).toString("utf8"));
    if (isObj(j) && typeof j.run === "string" && Number.isInteger(j.pid) && typeof j.started_at === "string") return { run: j.run, pid: j.pid as number, started_at: j.started_at };
  } catch { /* torn or missing */ }
  return null;
}
/** Removes a lock this run holds: its info, any claim left in it, and the directory. */
function removeLock(fs: CaptureFs, dir: string): void {
  for (let attempt = 0; ; attempt++) {
    for (const n of fs.readdir(dir)) { try { fs.unlink(join(dir, n)); } catch { /* absent */ } }
    try { fs.rmdir(dir); return; } catch (e) { if (errCode(e) !== "ENOTEMPTY" || attempt >= 8) throw e; }
  }
}
function writeText(fs: CaptureFs, path: string, text: string): void {
  const fd = fs.createExclusive(path);
  try { const b = Buffer.from(text); fs.write(fd, b, b.length); } finally { fs.close(fd); }
}

// A lock without its info, or a claim, is taken as held until it is this old: the time between the two calls that make
// a lock and write its info is far below it. The age is `deps.now()` minus the entry's modification time.
const LOCK_GRACE_MS = 60_000;
const CLAIMS = 16;
const sameLock = (a: LockInfo | null, b: LockInfo | null): boolean => (a === null || b === null ? a === b : a.run === b.run && a.pid === b.pid && a.started_at === b.started_at);

/**
 * Takes over a lock that is held by no live run (spec 449 AC-13, AC-14). The lock directory is never removed or
 * replaced by a run that does not hold it: a taker creates a claim file in it, exclusively, so that of several takers
 * one wins, and then looks again; when the lock is no longer the one it judged, it withdraws. Returns the claim's
 * path and the earlier run's info, or null when another run holds the lock or is taking it over.
 */
function takeOver(fs: CaptureFs, dir: string, deps: CaptureDeps): { claim: string; earlier: LockInfo | null } | null {
  const age = (p: string): number => deps.now() - fs.lstat(p).mtimeMs;
  let claim: string | null = null;
  try {
    const before = fs.lstat(dir);
    const earlier = readLock(fs, dir);
    if (earlier !== null ? deps.isAlive(earlier.pid) : age(dir) < LOCK_GRACE_MS) return null;
    for (let k = 0; k < CLAIMS && claim === null; k++) {
      const p = join(dir, `claim-${k}`);
      try { fs.close(fs.createExclusive(p)); claim = p; } catch (e) {
        if (errCode(e) !== "EEXIST") throw e;
        // A claim that is not old belongs to a taker at work; an old one was left by a taker that died.
        if (age(p) < LOCK_GRACE_MS) return null;
      }
    }
    if (claim === null) return null;
    const after = fs.lstat(dir);
    if (after.ino !== before.ino || after.dev !== before.dev || !sameLock(readLock(fs, dir), earlier)) {
      try { fs.unlink(claim); } catch { /* removed with the lock */ }
      return null;
    }
    return { claim, earlier };
  } catch (e) {
    // The lock went away under us: its run ended, or another took it.
    if (errCode(e) === "ENOENT" || errCode(e) === "ENOTDIR") return null;
    if (claim !== null) { try { fs.unlink(claim); } catch { /* gone */ } }
    throw e;
  }
}

export function capture(req: CaptureRequest, deps: CaptureDeps): CaptureResult {
  const { fs, repository } = deps;
  const ref = refusals(req, deps);
  if (ref.reasons.length > 0) return { outcome: "refused", reasons: ref.reasons };
  const plan = ref.plan!;
  const allowed = ref.allowed;

  // The lock: one call that fails when it exists.
  const lockDir = join(req.state, LOCK);
  let earlier: LockInfo | null = null;
  let tookOver = false;
  let claim: string | null = null;
  try { fs.mkdir(lockDir); } catch (e) {
    if (errCode(e) !== "EEXIST") throw e;
    const taken = takeOver(fs, lockDir, deps);
    if (taken === null) return { outcome: "overlap" };
    tookOver = true;
    earlier = taken.earlier;
    claim = taken.claim;
  }
  const startMs = deps.now();
  const checkpoint = iso(startMs);
  const id = deps.randomId();
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error("randomId must give 32 lowercase hexadecimal characters");
  const run = `run-${id}`;
  // The info replaces an earlier run's in one rename; the claim is given up only once the lock names this run.
  const infoNew = join(lockDir, `info.${run}.new`);
  writeText(fs, infoNew, JSON.stringify({ run, pid: process.pid, started_at: checkpoint }));
  fs.rename(infoNew, join(lockDir, "info.json"));
  if (claim !== null) fs.unlink(claim);
  const logPath = join(req.state, LOG);
  const append = (l: RunLine): void => fs.append(logPath, `${JSON.stringify(l)}\n`);

  if (tookOver) {
    append({
      format: RUN_FORMAT, version: 1, run: earlier?.run ?? "unknown", started_at: earlier?.started_at ?? checkpoint, ended_at: checkpoint, checkpoint: null,
      outcome: "interrupted", reasons: [], point: null, dataset_ids: [], files: 0, bytes: 0, bytes_added: null, next_check_at: null,
    });
    if (earlier !== null) removeStaging(fs, req.staging, earlier.run);
    repository.clearStaleLocks();
  }

  let outcome: RunOutcome = "failed";
  let reasons: string[] = [];
  let point: string | null = null;
  let bytesAdded: number | null = null;
  let nextCheck: string | null = null;
  let datasetIds: string[] = [];
  let files = 0;
  let bytes = 0;

  const end = (): CaptureResult => {
    removeStaging(fs, req.staging, run);
    const line: RunLine = {
      format: RUN_FORMAT, version: 1, run, started_at: checkpoint, ended_at: iso(deps.now()), checkpoint, outcome, reasons, point,
      dataset_ids: datasetIds, files, bytes, bytes_added: bytesAdded, next_check_at: nextCheck,
    };
    append(line);
    removeLock(fs, lockDir);
    const { dataset_ids: _ids, ...result } = line;
    void _ids;
    return result;
  };
  const defer = (h: Headroom): CaptureResult => { outcome = "deferred"; reasons = [...h.reasons]; nextCheck = h.next_check_at; return end(); };

  let stage: Stage;
  try { stage = createStage(fs, join(req.staging, run), MARKER, req.limits); } catch (e) {
    if (e instanceof RunError) { reasons = [e.code]; return end(); }
    throw e;
  }

  const sets: ManifestDataset[] = [];
  const failures = new Set<string>();
  try {
    for (let i = 0; i < allowed.length; i++) {
      const h = deps.headroom();
      if (h.decision === "defer") return defer(h);
      const c = allowed[i]!;
      try {
        const out = deps.methods[c.snapshot]!.run({ fs, stage, id: c.dataset, sources: c.sources, excludes: c.excludes, limits: req.limits });
        sets.push({ id: c.dataset, snapshot: c.snapshot, privacy: c.privacy, priority: c.priority, counts: out.counts, schema: out.schema, files: out.files, incomplete_tails: out.incomplete_tails, skipped: out.skipped });
      } catch (e) {
        if (e instanceof DatasetError) failures.add(e.code); else throw e;
      }
    }
  } catch (e) {
    if (e instanceof RunError) { reasons = [e.code]; return end(); }
    throw e;
  }
  if (failures.size > 0) { reasons = [...failures].sort(); return end(); }

  const h = deps.headroom();
  if (h.decision === "defer") return defer(h);

  const v = repository.version();
  if (v.outcome !== "ok") { outcome = "store-failed"; reasons = [v.outcome]; return end(); }
  const manifest: Manifest = {
    format: MANIFEST_FORMAT, version: 1, run, checkpoint,
    plan: { policy_version: plan.policy_version, catalog_version: plan.catalog_version, generated_at: plan.generated_at },
    repository: { kind: repository.kind, version: v.version }, datasets: sets, complete: true,
  };
  try {
    const f = stage.openFile("manifest.json");
    const b = Buffer.from(manifestText(manifest));
    f.write(b, b.length);
    f.close();
  } catch (e) {
    if (e instanceof RunError) { reasons = [e.code]; return end(); }
    throw e;
  }
  datasetIds = sets.map((s) => s.id);
  files = sets.reduce((a, s) => a + s.counts.files, 0);
  bytes = sets.reduce((a, s) => a + s.counts.bytes, 0);

  const RETRY: Outcome[] = ["failed", "no-exit"];
  let last: Outcome = "failed";
  for (let attempt = 1; attempt <= req.limits.store_attempts; attempt++) {
    if (attempt > 1) repository.clearStaleLocks();
    const s = repository.store(stage.setDir, { run, checkpoint });
    if (s.outcome === "ok") { outcome = "stored"; point = s.point; bytesAdded = s.bytes_added; return end(); }
    last = s.outcome;
    if (!RETRY.includes(s.outcome)) break;
  }
  outcome = "store-failed";
  reasons = [last];
  datasetIds = [];
  files = 0;
  bytes = 0;
  return end();
}

export interface RestoreDeps { fs: CaptureFs; repository: Repository }
export type RestoreResult =
  | { outcome: "verified" }
  | { outcome: "refused"; reasons: ["target-not-empty"] }
  | { outcome: "invalid"; codes: Record<string, number> }
  | { outcome: Exclude<Outcome, "ok"> };

const SAFE_REL = (p: string): boolean => p !== "" && !p.startsWith("/") && !p.includes("\0") && !p.split("/").some((s) => s === "" || s === "." || s === "..");

/** Restores a point into an empty directory and checks the result against its manifest, opening nothing but regular files. */
export function restoreSet(deps: RestoreDeps, point: string, target: string): RestoreResult {
  const { fs } = deps;
  let exists = true;
  try { exists = fs.lstat(target).kind === "dir" ? fs.readdir(target).length > 0 : true; } catch (e) { if (errCode(e) === "ENOENT") exists = false; else throw e; }
  if (exists) return { outcome: "refused", reasons: ["target-not-empty"] };
  const r = deps.repository.restore(point, target);
  if (r.outcome !== "ok") return { outcome: r.outcome };
  const codes: Record<string, number> = {};
  const add = (c: string): void => { codes[c] = (codes[c] ?? 0) + 1; };

  const present = new Set<string>();
  const walk = (dir: string, rel: string): void => {
    for (const n of fs.readdir(dir)) {
      const p = join(dir, n);
      const st = fs.lstat(p);
      const rr = rel === "" ? n : `${rel}/${n}`;
      if (st.kind === "dir") walk(p, rr); else if (st.kind === "file") present.add(rr); else add("unsafe-entry");
    }
  };
  walk(target, "");

  let manifest: Manifest | null = null;
  if (present.has("manifest.json")) {
    const fd = fs.openRead(join(target, "manifest.json"));
    try {
      const chunks: Buffer[] = [];
      const buf = new Uint8Array(65536);
      for (let p = 0; ; ) { const n = fs.read(fd, buf, buf.length, p); if (n === 0) break; p += n; chunks.push(Buffer.from(buf.subarray(0, n))); }
      manifest = parseManifest(Buffer.concat(chunks).toString("utf8"));
    } finally { fs.close(fd); }
  }
  if (manifest === null) { add("manifest-invalid"); return { outcome: "invalid", codes }; }
  const listed = new Set<string>(["manifest.json"]);
  for (const d of manifest.datasets) {
    for (const f of d.files) {
      if (!SAFE_REL(f.path)) { add("unsafe-path"); continue; }
      listed.add(f.path);
      if (!present.has(f.path)) { add("missing-file"); continue; }
      const fd = fs.openRead(join(target, f.path));
      try {
        const h = createHash("sha256");
        const buf = new Uint8Array(65536);
        let total = 0;
        for (let p = 0; ; ) { const n = fs.read(fd, buf, buf.length, p); if (n === 0) break; p += n; total += n; h.update(buf.subarray(0, n)); }
        if (total !== f.bytes || h.digest("hex") !== f.sha256) add("digest-mismatch");
      } finally { fs.close(fd); }
    }
  }
  for (const p of present) if (!listed.has(p)) add("extra-file");
  return Object.keys(codes).length === 0 ? { outcome: "verified" } : { outcome: "invalid", codes };
}
