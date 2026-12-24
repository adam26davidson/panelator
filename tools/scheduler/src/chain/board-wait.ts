import { MAX_BOARD_WAITS } from "../gates/index.ts";
import { parseHil } from "../firmware/hil.ts";
import { workflowRunId } from "../standing/events.ts";
import type { HilCheckRun } from "../github/types.ts";
import type { Claim } from "../state/claims.ts";
import { diffFilesAgainstBase } from "../runner/worktree.ts";
import { isFirmwarePr } from "../firmware/paths.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { BoardRun } from "../types.ts";
import { boardCheckName } from "./board-runs.ts";
import type { DriverDeps } from "./driver.ts";
import { boardAllSuccess, boardEnded, type BoardEntry, type BoardFacts, type BoardWait, type ChainEvent } from "./types.ts";

/** Spec 406 AC-5: the period after a dispatch in which its check must report, in scheduler running time. */
export const BOARD_REPORT_MS = 30 * 60_000;

const execFileP = promisify(execFile);
const gitOut = async (cwd: string, ...args: string[]): Promise<string> => (await execFileP("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).stdout;

type Green = Extract<ChainEvent, { type: "checks" }>;
type BoardEvent = Extract<ChainEvent, { type: "board" }>;

/** The latest check run of a list: the highest id. */
const latest = (runs: HilCheckRun[]): HilCheckRun | undefined => runs.reduce<HilCheckRun | undefined>((a, r) => (a === undefined || r.id > a.id ? r : a), undefined);

/**
 * The workflow run's id and URL of a check run. The harness creates the `hil-*` check runs itself, so their details URL is not a
 * workflow run's: the id is the `run_id` of the HIL result in the check's output text, as the board gate reads it. The details
 * URL is the fallback for a check run a job created.
 */
function factsOf(r: HilCheckRun, repo: string): BoardFacts {
  const parsed = parseHil(r.output_text);
  const run_id = parsed.ok ? parsed.result.run_id : workflowRunId(r.details_url ?? null);
  const url = run_id === null ? r.details_url ?? r.html_url ?? null : `https://github.com/${repo}/actions/runs/${run_id}`;
  return { conclusion: r.conclusion ?? "unknown", run_id, url };
}

/**
 * Spec 406 AC-2 to AC-8: one step of verify for a claim with a board request or an open board wait, on green checks, or null
 * when there is none (the checks are green and the chain goes on). The scheduler's reads happen here; the machine stores the result.
 */
export async function boardEvent(deps: DriverDeps, claim: Claim, green: Green): Promise<BoardEvent | null> {
  const st = claim.state;
  const pr = st.pr!;
  const fw = deps.cfg.firmware;
  const at = deps.now();
  const base = { type: "board" as const, sensitive: green.sensitive, at: at.toISOString() };
  const request = st.boardRequest ?? null;
  if (request) {
    if (request.head !== pr.head_sha) return { ...base, action: "dropped", note: `board runs dropped: the head is ${pr.head_sha.slice(0, 12)}, not ${request.head.slice(0, 12)}` };
    const names = request.runs.map(boardCheckName);
    let why: string | null = null;
    if (!fw) why = "the configuration has no firmware block";
    else if (!isFirmwarePr(await diffFilesAgainstBase(claim.worktree), fw.paths)) why = "the pull request's diff touches no path of firmware.paths";
    else if ((st.boardWaits ?? 0) >= MAX_BOARD_WAITS) why = `the pull request has already had ${MAX_BOARD_WAITS} board waits`;
    if (why !== null) {
      return { ...base, action: "refused", comment: `The board runs requested for ${request.head} (${names.join(", ")}) are not dispatched: ${why}. The chain goes on without them.`, note: `board runs not dispatched: ${why}` };
    }
    // Spec 406 AC-9: C stays reachable in the scheduler's clone under a ref that is never pushed, until the chain ends.
    await gitOut(claim.worktree, "update-ref", boardRef(claim.issue), request.head).catch((e: Error) => deps.log({ kind: "board-ref-failed", issue: claim.issue, error: e.message }));
    const hil = latest(await deps.gh.checkRunsNamed(request.head, fw!.hil_check));
    const wait: BoardWait = {
      head: request.head,
      hil: hil ? factsOf(hil, deps.cfg.repo) : { conclusion: null, run_id: null, url: null },
      entries: request.runs.map((run) => ({ run, check: boardCheckName(run), dispatches: 0, dispatched_at: null, conclusion: null, run_id: null, url: null })),
    };
    const comment = `Waiting for board runs on ${request.head}: ${names.join(", ")}. They are dispatched one at a time once the head's own checks have passed.`;
    return advance(deps, claim, base, wait, { counted: true, comment });
  }
  const wait = st.boardWait ?? null;
  if (!wait || boardEnded(wait) || wait.head !== pr.head_sha) return null;
  return advance(deps, claim, base, wait, {});
}

/** Reads the entries in order and decides this step: an ended entry, a dispatch, a wait, or the evidence run once all have ended. */
async function advance(deps: DriverDeps, claim: Claim, base: Pick<BoardEvent, "type" | "sensitive" | "at">, previous: BoardWait, extra: { counted?: boolean; comment?: string }): Promise<BoardEvent> {
  const now = deps.now();
  const entries: BoardEntry[] = previous.entries.map((e) => ({ ...e }));
  let dispatch: number | undefined;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    if (e.conclusion !== null) continue;
    const runs = await deps.gh.checkRunsNamed(previous.head, e.check);
    if (e.dispatches === 0) {
      const last = latest(runs);
      if (last && last.status === "completed" && last.conclusion === "success") {
        Object.assign(e, factsOf(last, deps.cfg.repo));
        continue;
      }
      Object.assign(e, { dispatches: 1, dispatched_at: now.toISOString() });
      dispatch = i;
      break;
    }
    const since = Date.parse(e.dispatched_at!);
    const mine = latest(runs.filter((r) => r.started_at && Date.parse(r.started_at) >= since));
    if (mine && mine.status === "completed") {
      Object.assign(e, factsOf(mine, deps.cfg.repo));
      continue;
    }
    const downtime = deps.host?.downtimeMs(since, now.getTime()) ?? 0;
    if (now.getTime() - since - downtime >= BOARD_REPORT_MS) {
      if (e.dispatches === 1) {
        Object.assign(e, { dispatches: 2, dispatched_at: now.toISOString() });
        dispatch = i;
      } else {
        Object.assign(e, { conclusion: "unreported", run_id: null, url: null });
        continue;
      }
    }
    break;
  }
  const wait: BoardWait = { ...previous, entries };
  if (boardEnded(wait)) {
    return { ...base, action: "evidence", wait, ...(extra.counted ? { counted: true } : {}), ...(extra.comment ? { comment: extra.comment } : {}), input: evidenceInput(wait, boardAllSuccess(wait)) };
  }
  return { ...base, action: "wait", wait, ...(dispatch !== undefined ? { dispatch } : {}), ...(extra.counted ? { counted: true } : {}), ...(extra.comment ? { comment: extra.comment } : {}) };
}

const inputsOf = (r: BoardRun): string => `mode ${r.mode}, scene ${r.scene}${r.budget_us ? `, budget_us ${r.budget_us}` : ""}`;
const factsText = (f: BoardFacts): string => `workflow run ${f.run_id ?? "(none)"} ${f.url ?? "(no URL)"}, conclusion ${f.conclusion ?? "(none)"}`;

/** Spec 406 AC-7: the evidence run's one item. */
export function evidenceInput(wait: BoardWait, allSuccess: boolean): string {
  const lines = [
    `Board runs on ${wait.head} have ended. The scheduler did not rebase the branch onto origin/main: this run starts on ${wait.head}, and its push fast-forwards.`,
    "",
    `- hil (the pull request's own check; ${inputsOf({ mode: "interp", scene: "spike" })}, no budget): ${factsText(wait.hil)}`,
    ...wait.entries.map((e) => `- ${e.check} (${inputsOf(e.run)}): ${factsText(e)}`),
    "",
    "Your work is to retrieve each run's result and console and write the record the spec asks for" +
      (allSuccess ? ", changing no measured input (every conclusion is `success`)." : ". At least one conclusion is not `success`: judge what failed, repair it if the cause is in this repository, and return `board_runs` again if the runs must be repeated."),
    "A run whose conclusion is `unreported` never reported a check in 30 minutes after its second dispatch and has no workflow run to read.",
  ];
  return lines.join("\n");
}

/** The ref that keeps the head of a board wait reachable in the scheduler's own clone; never pushed. */
export const boardRef = (issue: number): string => `refs/panelator/board/${issue}`;

/** Deletes the ref when the chain ends. */
export async function dropBoardRef(repoDir: string, issue: number): Promise<void> {
  await gitOut(repoDir, "update-ref", "-d", boardRef(issue)).catch(() => undefined);
}

/**
 * Spec 406 AC-9: for a chain whose last board wait ended with every conclusion `success` on C, the paragraph `Board evidence`:
 * whether a file matching `firmware.paths` differs between C and the tree the stage reads (the worktree's HEAD), compared as
 * trees. Null when there is no such wait.
 */
export async function boardEvidenceParagraph(deps: DriverDeps, claim: Claim): Promise<string | null> {
  const st = claim.state;
  const wait = st.boardWait;
  const fw = deps.cfg.firmware;
  if (!wait || !boardEnded(wait) || !boardAllSuccess(wait) || st.boardRequest || !fw) return null;
  const head = `Board evidence: the board runs ${wait.entries.map((e) => e.check).join(", ")} concluded success on ${wait.head}.`;
  let paths: string[];
  try {
    await gitOut(claim.worktree, "rev-parse", "--verify", `${wait.head}^{commit}`);
    const out = await gitOut(claim.worktree, "diff", "--name-only", wait.head, "HEAD");
    paths = out.split("\n").map((l) => l.trim()).filter(Boolean).filter((f) => isFirmwarePr([f], fw.paths));
  } catch {
    return `${head} ${wait.head} could not be read, so the comparison with the tree you read was not made.`;
  }
  if (paths.length === 0) return `${head} No file matching firmware.paths differs between ${wait.head} and the tree you read.`;
  return `${head} Files matching firmware.paths differ between ${wait.head} and the tree you read:\n${paths.map((p) => `- ${p}`).join("\n")}`;
}
