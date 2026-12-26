import { openIndex } from "../events/index.ts";
import { record } from "../events/store.ts";
import type { Notifier } from "../notify/types.ts";
import type { GitHubClient } from "../github/client.ts";
import { withStateLock, type ParameterStore } from "../parameters/store.ts";
import { parseDuration } from "../standing/registry.ts";
import type { StatePaths } from "../state/paths.ts";
import { readBoard, type BoardStatus } from "./board.ts";
import { isAncestor, readReleases, writeReleases, type FirmwareRelease } from "./releases.ts";

export interface PromoteDeps {
  paths: StatePaths;
  gh: Pick<GitHubClient, "setReleasePrerelease">;
  repoDir: string;
  now: () => Date;
  log: (rec: Record<string, unknown>) => void;
  parameters?: Pick<ParameterStore, "read">;
}

/** The promotion step's dependencies: the promotion's, and the Notifier that carries the owed messages (spec 480). */
export interface PromotionStepDeps extends PromoteDeps { notifier: Notifier }

export interface CriteriaInput {
  release: FirmwareRelease;
  releases: FirmwareRelease[];
  soakMs: number;
  board: BoardStatus;
  /** Whether the board left `ok` since the soak started. */
  boardLeftOk: boolean;
  descends: (newer: string, older: string) => boolean;
}

/**
 * AC-10's six criteria, each with its value. `latest` is false when a release that descends from this one is stable
 * (however it became stable) or is a beta release with a passed HIL result (spec 296 AC-1).
 */
export function criteria(i: CriteriaInput): Record<string, boolean> {
  const { release: r } = i;
  const s = r.soak;
  return {
    hil_passed: r.hil?.conclusion === "success",
    soaked: !!s?.last_at && Date.parse(s.last_at) - Date.parse(s.started_at) >= i.soakMs && s.results >= 2,
    soak_clean: !!s && s.clean && s.resets === 0,
    board_ok: i.board === "ok" && !i.boardLeftOk,
    latest: !i.releases.some((o) => o.tag !== r.tag && o.sha !== r.sha && (o.channel === "stable" || (o.channel === "beta" && o.hil?.conclusion === "success")) && i.descends(o.sha, r.sha)),
    not_demoted: r.demoted_at === null,
  };
}

function leftOkSince(paths: StatePaths, since: string): boolean {
  const db = openIndex(paths);
  try {
    return !!db.prepare("SELECT 1 FROM events WHERE kind = 'board.changed' AND json_extract(payload, '$.from') = 'ok' AND at >= ? LIMIT 1").get(new Date(since).toISOString());
  } finally {
    db.close();
  }
}

async function evaluate(d: PromoteDeps, release: FirmwareRelease, releases: FirmwareRelease[]): Promise<Record<string, boolean>> {
  const soakHours = String((await d.parameters?.read("firmware.soak_hours"))?.value ?? "72h");
  return criteria({
    release, releases, soakMs: parseDuration(soakHours), board: (await readBoard(d.paths)).status,
    boardLeftOk: release.soak ? leftOkSince(d.paths, release.soak.started_at) : false,
    descends: (newer, older) => isAncestor(d.repoDir, older, newer),
  });
}

const locked = <T>(p: StatePaths, work: () => Promise<T>): Promise<T> => withStateLock(p.firmwareReleases, work);

/**
 * The release edit, then the records: nothing is written unless the edit succeeded. The one write also leaves the mark
 * `notice_owed`: the message is made by the service's promotion step through the Notifier, never here (spec 480 AC-2).
 */
async function promote(d: PromoteDeps, releases: FirmwareRelease[], r: FirmwareRelease, by: "scheduler" | "maintainer"): Promise<void> {
  await d.gh.setReleasePrerelease(r.tag, false);
  const at = d.now();
  Object.assign(r, { channel: "stable", promoted_at: at.toISOString(), promoted_by: by, notice_owed: true });
  for (const o of releases) {
    if (o !== r && o.channel === "beta" && o.promoted_by === null && o.sha !== r.sha && isAncestor(d.repoDir, o.sha, r.sha)) o.promoted_by = "superseded";
  }
  await writeReleases(d.paths, releases);
  await record(d.paths, "firmware.promoted", at, { tag: r.tag, sha: r.sha, by, criteria: r.criteria ?? {} });
  d.log({ kind: "firmware-promoted", tag: r.tag, by });
}

export interface FirmwareTick { stable: string | null; next: { tag: string; waiting_on: string[] } | null }

const noticeText = (r: FirmwareRelease): string => `Firmware ${r.tag} was promoted to stable by the ${r.promoted_by}. Nothing to do.`;

/**
 * Spec 480 AC-1 to AC-3: one notification for each release that carries the mark, oldest promotion first. The mark goes
 * when the Notifier took the message; a throw leaves it for the next tick; nothing here can reject the step.
 */
async function notifyOwed(d: PromotionStepDeps, releases: FirmwareRelease[]): Promise<void> {
  let stale = false;
  for (const r of releases) {
    if (r.notice_owed && (r.channel !== "stable" || (r.promoted_by !== "scheduler" && r.promoted_by !== "maintainer"))) { delete r.notice_owed; stale = true; }
  }
  const failed = (r: FirmwareRelease, e: unknown) => d.log({ kind: "firmware-notice-failed", tag: r.tag, error: (e as Error).message });
  if (stale) await writeReleases(d.paths, releases).catch((e) => d.log({ kind: "firmware-notice-failed", error: (e as Error).message }));
  const owed = releases.filter((r) => r.notice_owed).sort((a, b) => Date.parse(a.promoted_at!) - Date.parse(b.promoted_at!));
  for (const r of owed) {
    let result: Awaited<ReturnType<Notifier["notify"]>>;
    try {
      result = await d.notifier.notify({ issue: 0, gate: "firmware", label: `promoted-${r.tag}`, text: noticeText(r) });
    } catch (e) {
      failed(r, e);
      continue;
    }
    if (result && result.channel === "suppressed") d.log({ kind: "firmware-notice-suppressed", tag: r.tag });
    delete r.notice_owed;
    try {
      await writeReleases(d.paths, releases);
    } catch (e) {
      failed(r, e);
    }
  }
}

/**
 * AC-10: supersedes the beta releases a stable release descends from (spec 296 AC-2), evaluates every beta release,
 * promotes at most one, only when `read` says this tick listed the releases (spec 296 AC-3), and says where the channels stand.
 */
export function promotionStep(d: PromotionStepDeps, read = true): Promise<FirmwareTick> {
  return locked(d.paths, async () => {
    const releases = await readReleases(d.paths);
    const stables = releases.filter((r) => r.channel === "stable");
    let swept = false;
    for (const b of releases) {
      if (b.channel !== "beta" || b.promoted_by !== null) continue;
      const by = stables.filter((s) => s.sha !== b.sha && isAncestor(d.repoDir, b.sha, s.sha)).sort((x, y) => Date.parse(y.promoted_at ?? y.published_at) - Date.parse(x.promoted_at ?? x.published_at))[0];
      if (!by) continue;
      b.promoted_by = "superseded";
      swept = true;
      d.log({ kind: "firmware-superseded", tag: b.tag, by: by.tag });
    }
    if (swept) await writeReleases(d.paths, releases);
    const onMain = releases.filter((r) => isAncestor(d.repoDir, r.sha, "origin/main"));
    const counted = [...onMain, ...stables.filter((s) => !onMain.includes(s))];
    const candidates = onMain.filter((r) => r.channel === "beta" && r.promoted_by === null).sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
    for (const r of candidates) r.criteria = await evaluate(d, r, counted);
    if (candidates.length) await writeReleases(d.paths, releases);
    const enabled = (await d.parameters?.read("firmware.promotion_enabled"))?.value ?? true;
    const ready = candidates.find((r) => Object.values(r.criteria!).every(Boolean));
    if (ready && enabled === true && read) {
      try {
        await promote(d, releases, ready, "scheduler");
      } catch (e) {
        d.log({ kind: "firmware-promotion-failed", tag: ready.tag, error: (e as Error).message });
      }
    }
    await notifyOwed(d, releases);
    const stable = releases.filter((r) => r.channel === "stable").sort((a, b) => Date.parse(b.promoted_at ?? b.published_at) - Date.parse(a.promoted_at ?? a.published_at))[0]?.tag ?? null;
    const next = candidates.find((r) => r.channel === "beta" && r.promoted_by === null);
    return { stable, next: next ? { tag: next.tag, waiting_on: Object.entries(next.criteria!).filter(([, ok]) => !ok).map(([name]) => name) } : null };
  });
}

/** The `firmware_promote` kind: whatever the criteria, which are recorded as evaluated. */
export function promoteByHand(d: PromoteDeps, tag: string): Promise<void> {
  return locked(d.paths, async () => {
    const releases = await readReleases(d.paths);
    const r = releases.find((x) => x.tag === tag);
    if (!r || r.channel !== "beta") throw new Error(`${tag} is not a recorded beta release`);
    r.criteria = await evaluate(d, r, releases);
    await promote(d, releases, r, "maintainer");
  });
}

/** The `firmware_demote` kind: back to beta, never promoted again by the scheduler. */
export function demoteByHand(d: Pick<PromoteDeps, "paths" | "gh" | "now">, tag: string, reason: string): Promise<void> {
  return locked(d.paths, async () => {
    const releases = await readReleases(d.paths);
    const r = releases.find((x) => x.tag === tag);
    if (!r) throw new Error(`${tag} is not a recorded release`);
    await d.gh.setReleasePrerelease(tag, true);
    const at = d.now();
    Object.assign(r, { channel: "beta", demoted_at: at.toISOString() });
    delete r.notice_owed;
    await writeReleases(d.paths, releases);
    await record(d.paths, "firmware.demoted", at, { tag, sha: r.sha, reason });
  });
}
