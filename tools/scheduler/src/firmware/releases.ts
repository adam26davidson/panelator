import { execFileSync } from "node:child_process";
import type { FirmwareConfig } from "../config.ts";
import { record } from "../events/store.ts";
import type { GitHubClient } from "../github/client.ts";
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
}

export const LIST_EVERY_MS = 600_000;

export interface ReleaseDeps {
  cfg: FirmwareConfig;
  paths: StatePaths;
  gh: Pick<GitHubClient, "listReleases" | "tagCommit" | "checkRunsNamed">;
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
  return { hil, soak: { started_at: main.completed_at, results: after.length, last_at: last?.completed_at ?? null, resets, clean: after.every((e) => e.outcome === "pass") } };
}

/** AC-8, AC-9: at most once every 600 seconds, records new releases, reads the HIL results and derives each beta release. */
export function readStep(d: ReleaseDeps): Promise<void> {
  return withStateLock(d.paths.firmwareReleases, () => readLocked(d));
}

async function readLocked(d: ReleaseDeps): Promise<void> {
  const listed = await readJson<{ at: string } | null>(d.paths.firmwareListed, null);
  if (listed && d.now().getTime() - Date.parse(listed.at) < LIST_EVERY_MS) return;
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
  for (const sha of new Set([head, ...releases.filter((r) => r.channel === "beta").map((r) => r.sha)])) {
    const runs = (await d.gh.checkRunsNamed(sha, d.cfg.hil_check)).filter((r) => r.status === "completed");
    runs.sort((a, b) => Date.parse(a.completed_at ?? "") - Date.parse(b.completed_at ?? ""));
    for (const run of runs) await takeResult(d.paths, d.now(), run, { sha, pr: null });
  }
  const reads = await readHilReads(d.paths);
  await writeReleases(d.paths, releases.map((r) => (r.channel === "beta" && isAncestor(d.repoDir, r.sha, "origin/main") ? { ...r, ...derive(r, reads) } : r)));
}
