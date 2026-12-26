import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).stdout;

/** Closed list: test:docs reads none of these directories. No setting extends it. */
export const DOCS_UNREAD_PRODUCT_DIRS = ["backend/", "firmware/", "web/", "widgets/", "sdk/"] as const;
export function isDocumentationPath(path: string): boolean {
  return path.endsWith(".md") && (
    ["specs/", "docs/designs/", "docs/decisions/"].some((dir) => path.startsWith(dir)) ||
    ["docs/product-spec.md", "docs/delivery-system-design.md", "docs/design-tree.md"].includes(path)
  );
}

/** --no-renames represents a rename as deletion + addition, so both sides are checked. */
export async function committedPaths(cwd: string, from: string, to: string): Promise<string[]> {
  return (await git(cwd, "diff", "--no-renames", "--name-only", "-z", from, to, "--")).split("\0").filter(Boolean);
}
/** `ownBase`: spec 473 AC-11, the start of a stacked head's own patch, read in place of the merge base `base`. */
export async function docsOnlyCanSkip(cwd: string, base: string, head: string, main: string, ownBase: string | null = null): Promise<boolean> {
  try {
    const own = await committedPaths(cwd, ownBase ?? base, head);
    const incoming = await committedPaths(cwd, base, main);
    return own.length > 0 && own.every(isDocumentationPath) &&
      incoming.every((path) => DOCS_UNREAD_PRODUCT_DIRS.some((dir) => path.startsWith(dir)));
  } catch {
    return false;
  }
}
export async function containsMain(cwd: string, head: string, main: string): Promise<boolean> {
  try {
    await git(cwd, "merge-base", "--is-ancestor", main, head);
    return true;
  } catch (e) {
    if ((e as { code?: number }).code === 1) return false;
    throw e;
  }
}
export async function mergeBase(cwd: string, head: string, main: string): Promise<string> {
  return (await git(cwd, "merge-base", head, main)).trim();
}
async function patchId(cwd: string, from: string, to: string): Promise<string | null> {
  const diff = await git(cwd, "diff", "--binary", from, to, "--");
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["patch-id", "--stable"], { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = ""; let err = "";
    child.stdout.setEncoding("utf8").on("data", (s: string) => { out += s; });
    child.stderr.setEncoding("utf8").on("data", (s: string) => { err += s; });
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(out.trim().split(/\s+/)[0] || null) : reject(new Error(`patch-id failed: ${err}`)));
    child.stdin.end(diff);
  });
}
export async function patchUnchanged(cwd: string, base: string, before: string, main: string, after: string, childrenResolved: boolean): Promise<boolean> {
  if (childrenResolved) return false;
  const a = await patchId(cwd, base, before);
  const b = await patchId(cwd, main, after);
  return a !== null && b !== null && a === b;
}

// One process-wide exclusion, shared across driver instances and all tracks.
let mergeTail: Promise<void> = Promise.resolve();
export async function exclusivelyMerge<T>(operation: () => Promise<T>): Promise<T> {
  const previous = mergeTail;
  let release!: () => void;
  mergeTail = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try { return await operation(); } finally { release(); }
}

/** Spec 439 section 3: the bound on a hold, in minutes of running time. No setting changes it. */
export const MERGE_HOLD_MAX_MIN = 120;

/** The parts of a claim the order reads. */
export interface OrderClaim {
  issue: number;
  outage?: { retry_at: string } | null;
  state: {
    stage: string;
    resumeStage?: string | null;
    pr?: { number: number; head_sha: string } | null;
    mergeHold?: { pr: number; head: string; since: string } | null;
    mergeQueued?: { pr: number; at: string } | null;
  };
}
export type DowntimeMs = (fromIso: string, toMs: number) => number;

/** Spec 439 section 3 (a) to (c): the claim's own hold, in force at `now`. */
export function ownHoldInForce(c: OrderClaim, now: Date, downtime: DowntimeMs = () => 0): boolean {
  const h = c.state.mergeHold;
  const pr = c.state.pr;
  if (!h || !pr || h.pr !== pr.number || h.head !== pr.head_sha) return false;
  const s = c.state;
  if (!(["verify", "review", "merge"].includes(s.stage) || (s.stage === "waiting" && s.resumeStage === "review"))) return false;
  const running = now.getTime() - new Date(h.since).getTime() - downtime(h.since, now.getTime());
  return running < MERGE_HOLD_MAX_MIN * 60_000;
}
/** Spec 439 (d): the claim that holds the next merge: the earliest `since`, then the lowest issue. */
export function mergeHolder<C extends OrderClaim>(claims: C[], now: Date, downtime: DowntimeMs = () => 0): C | null {
  let best: C | null = null;
  for (const c of claims) {
    if (!ownHoldInForce(c, now, downtime)) continue;
    if (!best) { best = c; continue; }
    const a = c.state.mergeHold!.since, b = best.state.mergeHold!.since;
    if (a < b || (a === b && c.issue < best.issue)) best = c;
  }
  return best;
}
/** Spec 439 AC-3: the first claim ahead of `x`, in the merge stage, with an earlier `mergeQueued`; one in a transient outage is not ahead. */
export function firstAhead<C extends OrderClaim>(claims: C[], x: OrderClaim, now: Date): C | null {
  const xq = x.state.mergeQueued;
  if (!xq || !x.state.pr || xq.pr !== x.state.pr.number) return null;
  let best: C | null = null;
  for (const c of claims) {
    if (c.issue === x.issue || c.state.stage !== "merge" || !c.state.pr) continue;
    if (c.outage && new Date(c.outage.retry_at) > now) continue;
    const q = c.state.mergeQueued;
    if (!q || q.pr !== c.state.pr.number) continue;
    const ahead = q.at < xq.at || (q.at === xq.at && c.issue < x.issue);
    if (!ahead) continue;
    if (!best || q.at < best.state.mergeQueued!.at || (q.at === best.state.mergeQueued!.at && c.issue < best.issue)) best = c;
  }
  return best;
}

/** Spec 482 AC-2: the claim is stacked-and-on-the-path part of the check applies to a stage only in these. */
export function stackCheckStage(s: { stage: string; resumeStage?: string | null }): boolean {
  return ["verify", "review", "merge"].includes(s.stage) || (s.stage === "waiting" && s.resumeStage === "review");
}

/**
 * Spec 482 AC-2: the part of a stacked claim's check that needs no request. `aheadSettled`: the claim of `stack.base_issue`
 * binds `stack.base_pr` and B with its own hold in force, so the pull request ahead is not read. `own`: the reason from
 * the claim's own hold, `bound` (it names P and H and fails only (c)) or `left` (none names P and H), or null.
 */
export function stackCheckLocal(
  c: OrderClaim & { state: { stack?: { pr: number; base_pr: number; base_issue: number; base: string; head: string } | null } },
  ahead: OrderClaim | null, now: Date, downtime: DowntimeMs = () => 0,
): { aheadSettled: boolean; own: "bound" | "left" | null } {
  const st = c.state.stack;
  const a = ahead?.state;
  const aheadSettled = !!st && !!ahead && ahead.issue === st.base_issue && !!a?.pr && a.pr.number === st.base_pr && a.pr.head_sha === st.base && ownHoldInForce(ahead, now, downtime);
  const h = c.state.mergeHold;
  const pr = c.state.pr;
  let own: "bound" | "left" | null = null;
  if (!h || !pr || h.pr !== pr.number || h.head !== pr.head_sha) own = "left";
  else if (!ownHoldInForce(c, now, downtime)) own = "bound";
  return { aheadSettled, own };
}

/** Spec 486 AC-1: the most claims of one train that are stacked. A named constant: no setting changes it. */
export const STACK_MAX = 3;

/** The parts of a claim the train reads. */
export interface TrainClaim extends OrderClaim {
  state: OrderClaim["state"] & {
    stack?: { pr: number; head: string; base: string; base_pr: number; base_issue: number } | null;
  };
}
const stackedOf = (c: TrainClaim): NonNullable<TrainClaim["state"]["stack"]> | null => {
  const s = c.state.stack, pr = c.state.pr;
  return s && pr && s.pr === pr.number && s.head === pr.head_sha ? s : null;
};

/**
 * Spec 486 section 3: the train is the holder and then, repeatedly, the claim on disk that is stacked on the member before it
 * (`stack.base_issue`, `stack.base_pr` and `stack.base` name that member's issue, pull request and bound head) and whose own
 * hold is in force. Empty when no claim holds.
 */
export function mergeTrain<C extends TrainClaim>(claims: C[], now: Date, downtime: DowntimeMs = () => 0): C[] {
  const holder = mergeHolder(claims, now, downtime);
  if (!holder) return [];
  const train: C[] = [holder];
  for (;;) {
    const last = train[train.length - 1];
    const next = claims.find((c) => {
      const s = stackedOf(c);
      return !!s && !train.includes(c) && s.base_issue === last.issue && s.base_pr === last.state.pr?.number && s.base === last.state.pr?.head_sha && ownHoldInForce(c, now, downtime);
    });
    if (!next) return train;
    train.push(next);
  }
}

/**
 * Spec 486 AC-1: the conditions that need no request. Returns the last member of the train (B is its bound head) when `y`
 * may be stacked on it, otherwise null. `wasStackedOnHead` is spec 482 AC-1's function applied to `y`.
 */
export function mayStack<C extends TrainClaim>(claims: C[], y: C, now: Date, wasStacked: boolean, downtime: DowntimeMs = () => 0): C | null {
  if (stackedOf(y) || wasStacked) return null;
  const train = mergeTrain(claims, now, downtime);
  if (train.length === 0 || train.includes(y)) return null;
  if (claims.some((c) => c !== y && stackedOf(c) && !train.includes(c))) return null;
  if (firstAhead(claims.filter((c) => !train.includes(c)), y, now)) return null;
  if (train.filter((c) => stackedOf(c)).length >= STACK_MAX) return null;
  const last = train[train.length - 1];
  return last.state.pr ? last : null;
}

/** Spec 486 AC-1: after the fetch, M is B or an ancestor of B. */
export async function mainWithinBase(cwd: string, main: string, base: string): Promise<boolean> {
  return main === base || containsMain(cwd, base, main);
}

const treeOf = async (cwd: string, rev: string): Promise<string> => (await git(cwd, "rev-parse", `${rev}^{tree}`)).trim();
/** `git merge-tree --write-tree a b`: the tree it gives when it ends clean, otherwise null. */
async function mergedTree(cwd: string, a: string, b: string): Promise<string | null> {
  try {
    return (await git(cwd, "merge-tree", "--write-tree", a, b)).split("\n")[0].trim() || null;
  } catch (e) {
    if ((e as { code?: number }).code === 1) return null;
    throw e;
  }
}

/** Spec 486 AC-6 (a): the tree of `main` is the tree of `base`. */
export async function mainHoldsBaseTree(cwd: string, main: string, base: string): Promise<boolean> {
  return (await treeOf(cwd, main)) === (await treeOf(cwd, base));
}
/** Spec 486 AC-6 (b): merging `head` into `main` ends clean and gives the tree of `head`. */
export async function mergeGivesHeadTree(cwd: string, main: string, head: string): Promise<boolean> {
  try { return (await mergedTree(cwd, main, head)) === (await treeOf(cwd, head)); } catch { return false; }
}
/** Spec 486 AC-6 (c): the paths that differ between the trees of `main` and `head`, sorted and distinct, as spec 473 reads `judged_paths`. */
export async function differingPaths(cwd: string, main: string, head: string): Promise<string[]> {
  const out = await git(cwd, "diff", "--name-only", "-z", main, head);
  return [...new Set(out.split("\0").filter(Boolean))].sort();
}
export async function judgedPathsHold(cwd: string, main: string, head: string, judged: string[] | null): Promise<boolean> {
  if (judged === null) return false;
  try {
    const now = await differingPaths(cwd, main, head);
    const want = [...new Set(judged)].sort();
    return now.length === want.length && now.every((p, i) => p === want[i]);
  } catch { return false; }
}
/** Spec 486 AC-6: the first of `a`, `b`, `c` that fails, or null when the test holds. */
export async function stackTest(cwd: string, main: string, stack: { base: string; head: string; judged_paths: string[] | null }): Promise<"a" | "b" | "c" | null> {
  try {
    if (!(await mainHoldsBaseTree(cwd, main, stack.base))) return "a";
    if (!(await mergeGivesHeadTree(cwd, main, stack.head))) return "b";
    if (!(await judgedPathsHold(cwd, main, stack.head, stack.judged_paths))) return "c";
    return null;
  } catch { return "a"; }
}

/**
 * Spec 486 AC-2: the prediction of the squash merge. C has B's tree and M as its only parent, made with no ref and never pushed;
 * it holds when `git merge-tree --write-tree C H` ends clean with the tree of H.
 */
export async function predictSquash(cwd: string, base: string, main: string, head: string): Promise<boolean> {
  try {
    const c = (await git(cwd, "-c", "user.name=panelator", "-c", "user.email=panelator@localhost", "commit-tree", await treeOf(cwd, base), "-p", main, "-m", "prediction")).trim();
    return predictsHead(cwd, c, head);
  } catch { return false; }
}
/** The pure part of the prediction: merging `squash` and `head` ends clean with the tree of `head`. */
export async function predictsHead(cwd: string, squash: string, head: string): Promise<boolean> {
  return mergeGivesHeadTree(cwd, squash, head);
}
