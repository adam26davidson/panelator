// Test-only (spec 483 AC-11 to AC-15): a synthetic replacement-laptop recovery. The world, the backends with a key, and the
// actions that compose the earlier children's libraries. Nothing under src/ imports it. No network module is imported:
// the fake hosting transport only makes the export before the source is removed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "vitest";
import { isHeld } from "../../scheduler/src/recovery/hold.ts";
import { rebuildRestoredIndex, reconcile } from "../../scheduler/src/recovery/reconcile.ts";
import { realCaptureFs } from "../src/capture-fs.ts";
import { restoreSet } from "../src/capture.ts";
import type { Catalog } from "../src/catalog.ts";
import { checklistOrder } from "../src/custody-register.ts";
import { exportCheck, gitCheck } from "../src/drill-checks.ts";
import { runDrill } from "../src/drill.ts";
import type { DrillRecord } from "../src/drill-record.ts";
import { GIT_ENV, GIT_PREFIX } from "../src/git-run.ts";
import { restoreGitArchive } from "../src/git-restore.ts";
import { exportHosting, readExport } from "../src/hosting-export.ts";
import { exportMethod } from "../src/method-export.ts";
import { gitBundle } from "../src/method-git-bundle.ts";
import { parseManifest } from "../src/manifest.ts";
import { writerCheckpoint } from "../src/method-writer-checkpoint.ts";
import { layoutSchedulerState } from "../src/restore-layout.ts";
import type { Action, Rollback } from "../src/rehearsal.ts";
import type { PlainResult, PointsResult, Repository } from "../src/repository.ts";
import { METHODS, planOf, type CapSpec } from "./capture-helpers.ts";
import { AT, plan as schedulerPlan, syntheticExport } from "./checkpoint-world.ts";
import { DummyKeyStore, generateDummyKey, keyFileOf } from "./dummy-keys.ts";
import { POLICY, VERSIONS, captureAt, removeMachine, request, stepClock, worldOn } from "./drill-helpers.ts";
import { fakeClock, fakeHosting, response } from "./fake-hosting.ts";
import { recordingGit } from "./git-runner.ts";
import { cleanTemp, mainCatalog, mainRegister, tempDir } from "./helpers.ts";
import { referenceRepository } from "./reference-repository.ts";
import { describeRestic } from "./restic-bin.ts";
import { rig } from "./restic-rig.ts";

export const SCHED = ["scheduler-work-state", "scheduler-notification-state", "scheduler-approvals", "scheduler-events", "scheduler-questions", "scheduler-saved-patches", "scheduler-parameters", "scheduler-actions"];
export const OTHERS = ["hil-last-good", "hardware-private-register", "git-repository", "github-hosting-metadata"];
export const ALL = [...SCHED, ...OTHERS];
export const T1 = "2026-12-25T12:30:00Z";
export const T2 = "2026-12-25T13:00:00Z";
export const DRILL_START = "2026-12-25T14:00:00Z";
const PATH = process.env.PATH!;

export interface RBackend { name: string; repo: Repository; open(key: string): Repository; key: string; mark(): void; damageSinceMark(): void }

function listFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) listFiles(p, out); else out.push(p); }
  return out;
}

/** A repository that answers wrong-key to every operation unless it was opened with the key it is bound to. */
function bound(real: Repository, key: string, presented: string): Repository {
  if (key === presented) return real;
  const wrong = (): { outcome: "wrong-key" } => ({ outcome: "wrong-key" });
  return {
    kind: real.kind, location: real.location, version: wrong, init: wrong, store: wrong, points: (): PointsResult => wrong(),
    verify: (): PlainResult => wrong(), restore: (): PlainResult => wrong(), clearStaleLocks: (): PlainResult => wrong(),
  };
}

export function referenceKeyed(): RBackend {
  const location = join(tempDir(), "repo");
  const repo = referenceRepository(location);
  const key = generateDummyKey();
  let before = new Set<string>();
  return {
    name: "reference", repo, key, open: (k) => bound(referenceRepository(location), key, k),
    mark: () => { before = new Set(listFiles(location)); },
    damageSinceMark: () => { for (const f of listFiles(location)) if (!before.has(f) && f.includes("/set/")) writeFileSync(f, Buffer.from(`damaged ${f}`)); },
  };
}

export function resticKeyed(bin: string): RBackend {
  const r = rig(bin);
  let before = new Set<string>();
  return {
    name: "restic", repo: r.repo, key: r.key, open: (k) => rig(bin, { root: r.root, location: r.location, key: k }).repo,
    mark: () => { before = new Set(listFiles(r.location)); },
    damageSinceMark: () => { for (const f of listFiles(join(r.location, "data"))) if (!before.has(f)) { chmodSync(f, 0o600); writeFileSync(f, Buffer.from(`damaged ${createHash("sha256").update(f).digest("hex")}`)); } },
  };
}

export function onBackends(name: string, body: (make: () => RBackend) => void): void {
  describe(`${name} (reference repository)`, () => body(referenceKeyed));
  describeRestic(`${name} (restic)`, (bin) => body(() => resticKeyed(bin)));
}

const gitEnv = { ...GIT_ENV, PATH, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...a: string[]): string => { const r = spawnSync("git", [...GIT_PREFIX, ...a], { cwd, env: gitEnv, encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");

/** The catalog on main with only the datasets the world captures among those it protects. */
export function worldCatalog(): Catalog {
  const c = mainCatalog();
  return { ...c, datasets: c.datasets.filter((d) => d.treatment !== "protect" || ALL.includes(d.id)) };
}

export interface World {
  backend: RBackend;
  sourceRefs: string;
  gone: string[];
  repoFiles(): Record<string, string>;
  catalog: Catalog;
}

export function repoFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of listFiles(dir)) out[f.slice(dir.length)] = sha(readFileSync(f));
  return out;
}

/** Two captures at T1 and T2 of the synthetic laptop, then every source removed. `left_out` keeps datasets out of both. */
export async function buildWorld(b: RBackend, o: { left_out?: string[] } = {}): Promise<World> {
  const w = worldOn(b.repo);
  const { root, dest } = await syntheticExport();
  writeFileSync(join(root, "events/index.sqlite"), "NOT A DATABASE");
  const hil = join(w.src, "hil-last-good");
  const reg = join(w.src, "register");
  mkdirSync(hil, { recursive: true });
  mkdirSync(join(reg, "try-1"), { recursive: true });
  writeFileSync(join(hil, "fw.bin"), "firmware one\n");
  const attach = { "try-1/bom.csv": "bom,1\n", "try-1/report.csv": "report,2\n" };
  for (const [f, t] of Object.entries(attach)) writeFileSync(join(reg, f), t);
  writeFileSync(join(reg, "register.json"), JSON.stringify({ exports: Object.entries(attach).map(([file, t]) => ({ file, sha256: sha(t) })) }));

  const src = tempDir();
  git(src, "init", "-b", "main");
  writeFileSync(join(src, "a"), "1\n");
  git(src, "add", "a");
  git(src, "commit", "-m", "one");
  git(src, "branch", "other");
  const sourceRefs = git(src, "for-each-ref", "--format=%(objectname) %(refname)");
  const recorder = recordingGit();
  const f = fakeHosting((p) => p === "/repos/o/r" ? response({ id: 1, default_branch: "main", has_discussions: false }) : p.endsWith("/protection") ? response({}, 403) : response([]));
  const c = fakeClock();
  const hosting = join(tempDir(), "e");
  await exportHosting({ fs: realCaptureFs, transport: f.transport, ...c }, { owner: "o", name: "r", dataset: "github-hosting-metadata", dest: hosting, limits: { max_pages: 2, max_requests: 60, attempts: 2, max_wait_s: 10 }, accept_denied: ["branch-protection"], marks: [] });

  const methods = {
    ...METHODS,
    "writer-checkpoint": writerCheckpoint({ root, export: dest, now: () => AT + 60_000, max_age_s: 3600 }),
    "git-bundle": gitBundle({ runner: recorder.runner, path: PATH, allow: ["refs/heads/main", "refs/heads/other"] }),
    export: exportMethod({ "github-hosting-metadata": { dir: hosting, now: c.now, max_age_s: 3600 } }),
  };
  const sched = schedulerPlan(root, SCHED, { "scheduler-events": [join(root, "events/index.sqlite")] }) as { captures: Array<{ snapshot: string; contract: Record<string, unknown> }> };
  const caps: CapSpec[] = [
    { dataset: "hil-last-good", sources: [hil] },
    { dataset: "hardware-private-register", sources: [reg] },
    { dataset: "git-repository", sources: [src], snapshot: "git-bundle" },
    { dataset: "github-hosting-metadata", sources: [], snapshot: "export" },
  ];
  const extra = planOf(caps, VERSIONS) as { captures: Array<{ snapshot: string; contract: Record<string, unknown> }> };
  for (const x of extra.captures) if (x.snapshot === "git-bundle" || x.snapshot === "export") x.contract = { source: "x", consistency: x.snapshot === "export" ? "adapter-export" : "bundle", incomplete_tail: "none", manifest: [] };
  const p = { ...sched, captures: [...sched.captures, ...extra.captures], policy_version: POLICY.version, catalog_version: 1 };
  const allowed = [...SCHED, ...OTHERS].filter((id) => !(o.left_out ?? []).includes(id));
  const take = (list: CapSpec[]): CapSpec[] => list.filter((x) => allowed.includes(x.dataset));
  const specs: CapSpec[] = [...SCHED.map((dataset) => ({ dataset, sources: [] })), ...caps];
  captureAt(w, take(specs), T1, methods, p);
  b.mark();
  writeFileSync(join(hil, "fw.bin"), "firmware two\n");
  captureAt(w, take(specs), T2, methods, p);

  const gone = [root, dest, src, hosting];
  removeMachine(w);
  for (const d of gone) rmSync(d, { recursive: true, force: true });
  return { backend: b, sourceRefs, gone: [...gone, w.src], repoFiles: () => repoFiles(b.repo.location), catalog: worldCatalog() };
}

export interface Rehearsal {
  repl: string;
  holding: string;
  log: string[];
  drill: DrillRecord | null;
  laid: { rebuilt: number; code: number | null } | null;
  clone: Array<{ name: string; object: string }>;
  report: { release: string; held: number } | null;
  actions: Record<string, Action>;
  rollbacks: Record<string, Rollback>;
}

/** Puts a dummy key in a holding directory, or none. */
export function holdingWith(key: string | null): string {
  const dir = join(tempDir(), "holding");
  if (key !== null) new DummyKeyStore(dir).set(key);
  else mkdirSync(dir, { recursive: true });
  return dir;
}

export function rehearsalOf(world: World, o: { key: string | null; before_layout?: (state: string) => void } ): Rehearsal {
  const { backend, catalog } = world;
  const repl = join(tempDir(), "replacement");
  mkdirSync(repl);
  const holding = holdingWith(o.key);
  const log: string[] = [];
  const fs = realCaptureFs;
  let repo: Repository = backend.repo;
  const drillClock = stepClock(DRILL_START, 1000);
  const recorder = recordingGit();
  const out: Rehearsal = { repl, holding, log, drill: null, laid: null, clone: [], report: null, actions: {}, rollbacks: {} };
  const stop = (...codes: string[]) => ({ outcome: "stopped" as const, codes, facts: {} });
  const pass = (facts = {}) => ({ outcome: "passed" as const, codes: [], facts });
  const made = { state: false };

  out.actions["prepare-host"] = () => { log.push("prepare-host"); return readdirSync(repl).length === 0 ? pass() : stop("host-not-empty"); };
  out.actions["recover-access"] = () => { log.push("recover-access"); return existsSync(keyFileOf(holding)) ? pass() : stop("key-missing"); };
  out.actions["open-repository"] = () => {
    log.push("open-repository");
    repo = backend.open(readFileSync(keyFileOf(holding), "utf8"));
    // Opening is the key and the list of points; the full integrity check is the drill's own, whose fallback a damaged point needs.
    const v = repo.points();
    return v.outcome === "ok" ? pass() : stop(v.outcome);
  };
  out.actions["restore-set"] = async () => {
    log.push("restore-set");
    const checks = [gitCheck({ runner: recorder.runner, path: PATH }), exportCheck()];
    const r = await runDrill({ fs, repository: repo, now: drillClock.now, checks }, request(catalog, { work: join(tempDir(), "drill-work") }));
    if ("codes" in r) return stop(...r.codes);
    out.drill = r;
    if (r.outcome === "failed") return stop("drill-failed");
    const pts = repo.points();
    const used = pts.outcome === "ok" ? pts.points.find((x) => x.checkpoint === r.checkpoint) : undefined;
    if (used === undefined) return stop("point-missing");
    const set = restoreSet({ fs, repository: repo }, used.id, join(repl, "set"));
    if (set.outcome !== "verified") return stop("restore-failed");
    const have = r.datasets.filter((d) => d.state !== "not-restored" && d.state !== "not-in-set").map((d) => d.id);
    const ok = r.datasets.filter((d) => d.state === "restore-verified" || d.state === "digest-verified").map((d) => d.id);
    return pass({ restored: have, verified: ok, loss: r.loss.map((l) => ({ priority: l.priority, window_s: l.window_s, rpo_s: l.rpo_s, met: l.met })), point: r.used_rank === 0 ? "latest" : "older" });
  };
  out.actions["restore-source"] = () => {
    log.push("restore-source");
    const r = restoreGitArchive({ fs, runner: recorder.runner, path: PATH }, { dir: join(repl, "set", "data", "git-repository"), target: join(repl, "clone") });
    out.clone = r.refs;
    if (r.status !== "verified") return stop(...r.codes, "restore-failed");
    const e = readExport(fs, join(repl, "set", "data", "github-hosting-metadata"));
    return e.status === "verified" ? pass() : stop("export-unreadable");
  };
  out.actions["layout-scheduler"] = async () => {
    log.push("layout-scheduler");
    const set = join(repl, "set");
    const m = parseManifest(Buffer.from(fs.readFile(join(set, "manifest.json"))).toString("utf8"));
    const target = join(repl, "state");
    o.before_layout?.(target);
    const laid = layoutSchedulerState({ fs, now: () => Date.parse("2026-12-25T15:00:00Z") }, { set, catalog, target, point: m!.run });
    if (laid.outcome !== "held") return stop(laid.code ?? "target-invalid");
    made.state = true;
    const idx = rebuildRestoredIndex(target);
    out.laid = { rebuilt: idx.events, code: null };
    return pass({ hold: isHeld({ recoveryHold: join(target, "recovery-hold.json") }) });
  };
  out.actions["restore-evidence"] = () => {
    log.push("restore-evidence");
    const dir = join(repl, "set", "data", "hardware-private-register", "0");
    const doc = JSON.parse(readFileSync(join(dir, "register.json"), "utf8")) as { exports: Array<{ file: string; sha256: string }> };
    for (const e of doc.exports) if (!existsSync(join(dir, e.file)) || sha(readFileSync(join(dir, e.file))) !== e.sha256) return stop("attachment-missing");
    return pass();
  };
  out.actions["reissue-secrets"] = () => { log.push("reissue-secrets"); return pass({ reissue_pending: checklistOrder(mainRegister()).filter((c) => c.method === "reissue").length }); };
  out.actions["reconcile"] = async () => {
    log.push("reconcile");
    const r = await reconcile(join(repl, "state"), { observed_at: "2026-12-26T00:00:00Z", issues: null, sent: null, approvals: null, deployment: null });
    const held = r.items.filter((i) => i.held).length;
    out.report = { release: r.release, held };
    return pass({ held_items: held, truth_unavailable: true });
  };

  out.rollbacks["prepare-host"] = () => { log.push("back prepare-host"); };
  out.rollbacks["recover-access"] = () => { log.push("back recover-access"); };
  out.rollbacks["open-repository"] = () => { log.push("back open-repository"); };
  out.rollbacks["restore-set"] = () => { log.push("back restore-set"); rmSync(join(repl, "set"), { recursive: true, force: true }); };
  out.rollbacks["restore-source"] = () => { log.push("back restore-source"); rmSync(join(repl, "clone"), { recursive: true, force: true }); };
  out.rollbacks["layout-scheduler"] = () => { log.push("back layout-scheduler"); if (made.state) rmSync(join(repl, "state"), { recursive: true, force: true }); };
  out.rollbacks["restore-evidence"] = () => { log.push("back restore-evidence"); };
  out.rollbacks["reissue-secrets"] = () => { log.push("back reissue-secrets"); };
  out.rollbacks["reconcile"] = () => { log.push("back reconcile"); };
  return out;
}

export { cleanTemp };
