import { execFileSync } from "node:child_process";
import type { FirmwareConfig } from "../config.ts";
import { record } from "../events/store.ts";
import type { GitHubClient } from "../github/client.ts";
import type { HilCheckRun, WorkflowRun } from "../github/types.ts";
import { withStateLock } from "../parameters/store.ts";
import { validate } from "../schema/validate.ts";
import type { StatePaths } from "../state/paths.ts";
import { readHilReads, takeResult, type HilRead } from "./hil.ts";
import { readJson, writeJson } from "./json.ts";

/** One release of `firmware/releases.json` (AC-8). */
export interface FirmwareRelease {
  tag: string;
  sha: string;
  published_at: string;
  channel: "beta" | "stable";
  hil: { conclusion: string; check_run_id: number; at: string } | null;
  soak: { started_at: string; results: number; last_at: string | null; resets: number | null; clean: boolean } | null;
  promoted_at: string | null;
  promoted_by: "scheduler" | "maintainer" | "superseded" | null;
  demoted_at: string | null;
  criteria: Record<string, boolean> | null;
  /** Spec 480: the promotion's message is owed; absent means nothing is owed. */
  notice_owed?: true;
}

export const LIST_EVERY_MS = 600_000;

export interface ReleaseDeps {
  cfg: FirmwareConfig;
  paths: StatePaths;
  gh: Pick<GitHubClient, "listReleases" | "tagCommit" | "checkRunsNamed" | "workflowRuns">;
  repoDir: string;
  now: () => Date;
  log: (rec: Record<string, unknown>) => void;
  fetchOrigin: () => Promise<void>;
}

export const readReleases = (p: StatePaths): Promise<FirmwareRelease[]> => readJson<FirmwareRelease[]>(p.firmwareReleases, []);

export async function writeReleases(p: StatePaths, releases: FirmwareRelease[]): Promise<void> {
  for (const r of releases) {
    const v = validate("firmware-release", r);
    if (!v.ok) throw new Error(`invalid firmware release ${r.tag}: ${v.errors.join("; ")}`);
  }
  await writeJson(p.firmwareReleases, releases);
}

/** Whether `a` is an ancestor of (or is) `b`; false when the checkout does not have either. */
export function isAncestor(repoDir: string, a: string, b: string): boolean {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: repoDir, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** AC-9: a beta release's `hil` and `soak`, derived from every result read, so the order of publication and result does not matter. */
export function derive(release: FirmwareRelease, reads: HilRead[]): Pick<FirmwareRelease, "hil" | "soak"> {
  const byTime = (a: HilRead, b: HilRead) => Date.parse(a.completed_at) - Date.parse(b.completed_at);
  const main = reads.filter((e) => e.kind === "main" && e.sha === release.sha).sort(byTime)[0];
  if (!main) return { hil: null, soak: null };
  const hil = { conclusion: main.conclusion ?? "unknown", check_run_id: main.check_run_id, at: main.completed_at };
  if (main.conclusion !== "success") return { hil, soak: null };
  const after = reads.filter((e) => Date.parse(e.completed_at) > Date.parse(main.completed_at) && e.firmware_sha === release.sha).sort(byTime);
  const last = after.at(-1);
  // Spec 255 AC-5: the largest count read for the image, `before` reads included; unknown (null) when any is unknown.
  const counts: (number | null)[] = [];
  for (const e of reads.filter((r) => Date.parse(r.completed_at) > Date.parse(main.completed_at))) {
    if (e.firmware_sha === release.sha) counts.push(e.resets);
    if (e.before_sha === release.sha) counts.push(e.before_resets ?? null);
  }
  const resets = counts.some((c) => c === null || c < 0) ? null : counts.length === 0 ? 0 : Math.max(...(counts as number[]));
  // Spec 420 AC-1: an outcome is read only when the run judged the release's image: a soak run (it flashed nothing)
  // or a run whose own `sha` is the release's. A pr or main run on another commit is in the soak because it flashed the image back.
  const clean = after.every((e) => (e.kind !== "soak" && e.sha !== release.sha) || e.outcome === "pass");
  return { hil, soak: { started_at: main.completed_at, results: after.length, last_at: last?.completed_at ?? null, resets, clean } };
}

/** AC-8, AC-9: at most once every 600 seconds, records new releases, reads the HIL results and derives each beta release. */
export function readStep(d: ReleaseDeps): Promise<boolean> {
  return withStateLock(d.paths.firmwareReleases, () => readLocked(d));
}

/** Resolves true when this call listed the releases and read the results without an error, false when the last listing was too recent. */
async function readLocked(d: ReleaseDeps): Promise<boolean> {
  const listed = await readJson<{ at: string } | null>(d.paths.firmwareListed, null);
  if (listed && d.now().getTime() - Date.parse(listed.at) < LIST_EVERY_MS) return false;
  // Written first: a listing that fails is tried again in 600 seconds, not at the next tick.
  await writeJson(d.paths.firmwareListed, { at: d.now().toISOString() });
  const published = (await d.gh.listReleases()).filter((r) => !r.draft && r.tag_name.startsWith(d.cfg.release_tag_prefix));
  await d.fetchOrigin();
  const releases = await readReleases(d.paths);
  for (const p of published) {
    if (releases.some((r) => r.tag === p.tag_name)) continue;
    const entry: FirmwareRelease = {
      tag: p.tag_name, sha: await d.gh.tagCommit(p.tag_name), published_at: p.published_at ?? d.now().toISOString(), channel: p.prerelease ? "beta" : "stable",
      hil: null, soak: null, promoted_at: null, promoted_by: null, demoted_at: null, criteria: null,
    };
    releases.push(entry);
    await writeReleases(d.paths, releases);
    await record(d.paths, "firmware.published", d.now(), { tag: entry.tag, sha: entry.sha, channel: entry.channel });
    if (!isAncestor(d.repoDir, entry.sha, "origin/main")) d.log({ kind: "firmware-release-off-main", tag: entry.tag });
  }
  const head = execFileSync("git", ["rev-parse", "origin/main"], { cwd: d.repoDir, encoding: "utf8" }).trim();
  const readAt = d.now();
  let failure: unknown = null;
  let selected = new Map<string, WorkflowRun[]>();
  try {
    selected = selectRuns(await d.gh.workflowRuns(d.cfg.hil_workflow));
  } catch (e) {
    failure = e;
  }
  const known = recordOf(d.gh);
  const due = failure ? [] : dueShas(selected, known, await readHilReads(d.paths));
  const shas = new Set([head, ...releases.filter((r) => r.channel === "beta").map((r) => r.sha), ...due]);
  const gathered = new Map<number, { run: HilCheckRun; sha: string }>();
  const done: string[] = [];
  for (const sha of shas) {
    try {
      for (const run of (await d.gh.checkRunsNamed(sha, d.cfg.hil_check)).filter((r) => r.status === "completed")) {
        if (!gathered.has(run.id)) gathered.set(run.id, { run, sha });
      }
      done.push(sha);
    } catch (e) {
      failure ??= e;
    }
  }
  const time = (r: HilCheckRun) => (r.completed_at ? Date.parse(r.completed_at) : readAt.getTime());
  const batch = [...gathered.values()].sort((a, b) => time(a.run) - time(b.run) || a.run.id - b.run.id);
  for (const { run, sha } of batch) await takeResult(d.paths, d.now(), run, { sha, pr: null });
  // Recorded only once the batch is consumed: a SHA whose listing or consumption failed is listed again.
  for (const sha of done) if (selected.has(sha)) known.runs.set(sha, snapshot(selected.get(sha)!));
  const reads = await readHilReads(d.paths);
  await writeReleases(d.paths, releases.map((r) => (r.channel === "beta" && isAncestor(d.repoDir, r.sha, "origin/main") ? { ...r, ...derive(r, reads) } : r)));
  if (failure) throw failure;
  return true;
}

type RunState = { status: string; updated_at: string; run_attempt: number };
interface Known { seeded: boolean; runs: Map<string, Map<number, RunState>> }
// The client lives as long as the process; the dependencies are rebuilt on every tick, so the record is keyed by the client.
const records = new WeakMap<object, Known>();

function recordOf(gh: object): Known {
  let k = records.get(gh);
  if (!k) records.set(gh, (k = { seeded: false, runs: new Map() }));
  return k;
}

const snapshot = (runs: WorkflowRun[]): Map<number, RunState> => new Map(runs.map((r) => [r.id, { status: r.status, updated_at: r.updated_at, run_attempt: r.run_attempt }]));

/** Spec 290 AC-1: the runs of the main branch from a push, schedule or dispatch, grouped by head SHA. */
function selectRuns(runs: WorkflowRun[]): Map<string, WorkflowRun[]> {
  const out = new Map<string, WorkflowRun[]>();
  for (const r of runs) {
    if (r.head_branch !== "main" || !["push", "schedule", "workflow_dispatch"].includes(r.event)) continue;
    out.set(r.head_sha, [...(out.get(r.head_sha) ?? []), r]);
  }
  return out;
}

/**
 * Spec 290 AC-2: the discovered SHAs whose checks can have changed. After the first successful listing of a process the
 * comparison is with the run values seen when the SHA was last listed; before it, with `hil-read.json`.
 */
function dueShas(selected: Map<string, WorkflowRun[]>, known: Known, entries: HilRead[]): string[] {
  const out: string[] = [];
  const t = (s: string) => Date.parse(s);
  const newest = (es: HilRead[]) => Math.max(...es.map((e) => t(e.completed_at)));
  const seeding = !known.seeded;
  for (const [sha, runs] of selected) {
    let due: boolean;
    if (runs.some((r) => r.status !== "completed")) due = true;
    else if (!seeding) {
      const seen = known.runs.get(sha);
      due = runs.some((r) => {
        const o = seen?.get(r.id);
        return !o || o.status !== r.status || o.updated_at !== r.updated_at || o.run_attempt !== r.run_attempt;
      });
    } else {
      const own = entries.filter((e) => e.sha === sha);
      if (own.length > 0) due = runs.some((r) => t(r.run_started_at) > newest(own));
      else if (entries.length === 0) due = true;
      else due = runs.some((r) => t(r.updated_at) > newest(entries));
      if (!due) known.runs.set(sha, snapshot(runs));
    }
    if (due) out.push(sha);
  }
  // An empty listing (no workflow yet) is not a baseline: the first real one seeds.
  if (selected.size > 0) known.seeded = true;
  return out;
}
