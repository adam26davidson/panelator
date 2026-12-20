import { sendBoardAlert, boardHeld, readBoard, type AlertDeps } from "./board.ts";
import type { PromoteDeps, FirmwareTick } from "./promote.ts";
import { promotionStep } from "./promote.ts";
import { readStep, type ReleaseDeps } from "./releases.ts";
import { isFirmwarePr } from "./paths.ts";
import type { GitHubClient } from "../github/client.ts";

/**
 * The release step of a tick: read, then evaluate. A failed read is reported and the stored records are still evaluated,
 * but the scheduler promotes only at a tick whose read listed the releases (spec 296 AC-3).
 */
export async function releaseTick(d: ReleaseDeps & PromoteDeps, errors: string[]): Promise<FirmwareTick | null> {
  const read = await readStep(d).catch((e: Error) => {
    errors.push(`firmware releases: ${e.message}`);
    return false;
  });
  return promotionStep(d, read).catch((e: Error) => {
    errors.push(`firmware promotion: ${e.message}`);
    return null;
  });
}

/** AC-7 and AC-11: the message owed, and the tick line's field. */
export async function boardTick(d: AlertDeps): Promise<{ status: string; since: string | null }> {
  await sendBoardAlert(d);
  const { status, since } = await readBoard(d.paths);
  return { status, since };
}

/** AC-5, as amended by spec 297 AC-2: while the board is held, the issues with an open firmware PR that `authors` opened from a branch of this repository, and the paths the shortlist skips by. */
export async function firmwareHold(paths: ReleaseDeps["paths"], gh: Pick<GitHubClient, "openPullRequestsFiles">, globs: string[], authors: string[]): Promise<{ issues: Set<number>; paths: string[] } | undefined> {
  if (!boardHeld(await readBoard(paths))) return undefined;
  const issues = new Set<number>();
  for (const pr of await gh.openPullRequestsFiles(authors)) {
    const m = /^(?:issue|spec|design)-(\d+)$/.exec(pr.head_ref);
    if (m && pr.in_repo && isFirmwarePr(pr.files, globs)) issues.add(Number(m[1]));
  }
  return { issues, paths: globs };
}
