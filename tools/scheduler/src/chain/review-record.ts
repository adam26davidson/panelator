/**
 * Spec 228: the per-criterion record of a normal review, handed with the diff since to the next review of the same pull
 * request, and the check that the re-review kept every criterion the record names.
 */
import type { ReviewRecord } from "../state/claims.ts";
import type { MainUpdate, Stack } from "./types.ts";
import type { CriterionEntry, ReviewResult } from "../types.ts";

/** Spec 228 AC-5: a diff since longer than this is not handed. */
export const MAX_DIFF_CHARS = 60_000;

/** Runs `git <args>` in the worktree and returns stdout; rejects when git fails. */
export type Git = (...args: string[]) => Promise<string>;

export interface RecordContext { pr: number; head_sha: string; profile: string; run_id: string }

/** Spec 228 AC-3: the record a normal review's result leaves, or null when it leaves none (no `criteria`, or no verdict to record). */
export function buildRecord(result: ReviewResult, ctx: RecordContext, previous?: { record: ReviewRecord; decisions: CriterionDecision[] }): ReviewRecord | null {
  if (!result.criteria) return null;
  if (result.verdict !== "approve" && result.verdict !== "changes_requested") return null;
  const earlier = new Map(previous?.record.criteria.map((c) => [c.criterion, c]));
  const decisions = new Map(previous?.decisions.map((d) => [d.criterion, d]));
  // Spec 288 AC-6: only the kept record is canonicalized, never the run's result, event or PR output.
  const criteria = result.criteria.map((c) => {
    if (!previous || !c.carried) return c;
    const was = earlier.get(c.criterion);
    const decision = decisions.get(c.criterion);
    if (!was || !decision?.may_carry) throw new Error(`cannot keep refused carry ${c.criterion}`);
    return { criterion: c.criterion, judged: was.judged, evidence: [...decision.evidence], carried: true };
  });
  return { ...ctx, verdict: result.verdict, findings_on_pr: result.findings_on_pr ?? [], criteria };
}

export type CriterionDecision =
  | { criterion: string; may_carry: false; reason: string }
  | { criterion: string; may_carry: true; evidence: string[] };

export type ReReview =
  | { handed: true; text: string; from_run_id: string; reviewed_head: string; head: string; paths: string[]; diff_chars: number; decisions: CriterionDecision[]; criteria: number; may_carry: number }
  | { handed: false; reason: "no record" | "other pr" | "other profile" | "rescue" | "reviewed head missing" | "diff too long" };

/** `stack`/`ownBase`: spec 473 AC-9, the stacked record and the start of the own patch of the bound head `head`; absent when it is not stacked. */
export interface HandInput { record: ReviewRecord | undefined; pr: number; head: string; profile: string; rescue: boolean; ownBase?: string | null }

const lines = (out: string): string[] => out.split("\0").filter(Boolean);

/** The files the pull request changes at `head`, against its merge base with origin/main. */
async function changedAt(git: Git, head: string): Promise<string[]> {
  return lines(await git("diff", "--name-only", "-z", `origin/main...${head}`));
}

/** Spec 228 AC-4, AC-5: whether the record is handed to this review and, if so, the text of `re_review`. */
export async function prepareReReview(git: Git, i: HandInput): Promise<ReReview> {
  const rec = i.record;
  if (!rec) return { handed: false, reason: "no record" };
  if (rec.pr !== i.pr) return { handed: false, reason: "other pr" };
  if (rec.profile !== i.profile) return { handed: false, reason: "other profile" };
  if (i.rescue) return { handed: false, reason: "rescue" };
  try {
    await git("cat-file", "-e", `${rec.head_sha}^{commit}`);
  } catch {
    return { handed: false, reason: "reviewed head missing" };
  }
  const boundPaths = i.ownBase ? lines(await git("diff", "--name-only", "-z", i.ownBase, i.head)) : await changedAt(git, i.head);
  const union = [...new Set([...(await changedAt(git, rec.head_sha)), ...boundPaths])].sort();
  // An empty pathspec after `--` would diff the whole tree.
  const diff = union.length ? await git("diff", rec.head_sha, i.head, "--", ...union) : "";
  // The paths the diff since touches: the files in that diff, not the whole union.
  const paths = union.length ? lines(await git("diff", "--name-only", "-z", rec.head_sha, i.head, "--", ...union)).sort() : [];
  if (diff.length > MAX_DIFF_CHARS) return { handed: false, reason: "diff too long" };
  const decisions = decideCriteria(rec, await analyzeEvidence(git, rec, i.head));
  const text = [
    `Reviewed head: ${rec.head_sha} (run ${rec.run_id})`,
    `Current head: ${i.head}`,
    `Earlier verdict: ${rec.verdict}\nEarlier findings: ${JSON.stringify(rec.findings_on_pr)}`,
    `Record (criteria):\n${JSON.stringify(rec.criteria)}`,
    `Per criterion:\n${decisions.map((d) => `${d.criterion}: ${d.may_carry ? `may carry ${JSON.stringify(d.evidence)}` : `judge again (${d.reason})`}`).join("\n")}`,
    `Paths the diff since touches:\n${paths.length ? paths.join("\n") : "(none)"}`,
    `Diff since the reviewed head:\n${diff.trim() ? diff : "(empty)"}`,
  ].join("\n\n");
  return { handed: true, text, from_run_id: rec.run_id, reviewed_head: rec.head_sha, head: i.head, paths, diff_chars: diff.length, decisions, criteria: decisions.length, may_carry: decisions.filter((d) => d.may_carry).length };
}

/** Spec 403: the two passes use the same eligibility and presentation rules, but
 * callers supply only the current pass's record and profile.
 */
export interface ReviewPreparationInput extends HandInput {
  security: boolean;
  mainUpdate?: MainUpdate | null;
  specPath: string | null;
  /** Spec 479 AC-1: the stacked record, given only when spec 473 AC-2 counts it; it replaces `mainUpdate` entirely. */
  stack?: Stack | null;
  /** Spec 479 AC-3: the pull requests of the train ahead, nearest first, with their titles cut to one line (null when unread). */
  train?: StackTrain;
}
export interface StackTrain { prs: { number: number; title: string | null }[]; unread: boolean }
export interface ReviewPreparation {
  /** True for the text of a stacked update (spec 479); the driver logs it as `stacked-update-review`. */
  stacked?: boolean;
  main_update?: string;
  mode?: "scoped" | "full";
  reason?: string | null;
  re_review: ReReview | null;
}
export const MAX_MAIN_CHANGE_CHARS = 20_000;

function cutMainLists(text: string): { text: string; cut: boolean } {
  if (text.length <= MAX_MAIN_CHANGE_CHARS) return { text, cut: false };
  const all = text.split("\n");
  const kept: string[] = [];
  let length = 0;
  for (const line of all) {
    const suffix = `\n(${all.length - kept.length} lines omitted)`;
    if (length + line.length + 1 + suffix.length > MAX_MAIN_CHANGE_CHARS) break;
    kept.push(line); length += line.length + 1;
  }
  return { text: `${kept.join("\n")}\n(${all.length - kept.length} lines omitted)`, cut: true };
}

const PR_MARK = -1;

/** The cut of `cutMainLists` over the lists of a stacked text; the lines naming pull requests are placed at the mark, not counted and not cut. */
function cutStackedLists(all: (string | typeof PR_MARK)[], block: string[]): { text: string; cut: boolean } {
  const plain = all.filter((l): l is string => l !== PR_MARK);
  const full = plain.join("\n");
  const place = (kept: (string | typeof PR_MARK)[]): string[] => kept.flatMap((l) => (l === PR_MARK ? block : [l]));
  if (full.length <= MAX_MAIN_CHANGE_CHARS) return { text: place(all).join("\n"), cut: false };
  const kept: (string | typeof PR_MARK)[] = [];
  let length = 0;
  let n = 0;
  for (const line of all) {
    if (line === PR_MARK) { kept.push(line); continue; }
    const suffix = `\n(${plain.length - n} lines omitted)`;
    if (length + line.length + 1 + suffix.length > MAX_MAIN_CHANGE_CHARS) break;
    kept.push(line); length += line.length + 1; n++;
  }
  const out = place(kept);
  if (!kept.includes(PR_MARK)) out.push(...block);
  out.push(`(${plain.length - n} lines omitted)`);
  return { text: out.join("\n"), cut: true };
}

async function prepareStacked(git: Git, i: ReviewPreparationInput, s: Stack): Promise<ReviewPreparation> {
  const a = (await git("merge-base", s.before, s.base)).trim();
  const paths = lines(await git("diff", "--no-renames", "--name-only", "-z", a, s.base, "--"));
  const commits = await git("log", "--first-parent", "--format=%h %s", `${a}..${s.main_sha}`);
  const status = await git("diff", "--name-status", a, s.base, "--");
  const train = i.train ?? { prs: [{ number: s.base_pr, title: null }], unread: false };
  const block = ["Pull requests of the train ahead (nearest first):",
    ...train.prs.map((p) => (p.title === null ? `#${p.number} (title not read)` : `#${p.number} ${p.title}`))];
  if (train.unread) block.push(`The pull requests ahead of #${train.prs[train.prs.length - 1]?.number ?? s.base_pr} could not be read.`);
  const lists = cutStackedLists([
    "Main commits (first parent):", ...(commits.trimEnd() || "(none)").split("\n"), PR_MARK,
    "Paths that differ:", ...(status.trimEnd() || "(none)").split("\n"),
  ], block);
  const reason: string | null = i.rescue ? "rescue"
    : !s.patch_unchanged ? "patch changed"
    : paths.some((p) => p.startsWith("agents/") || p === "AGENTS.md" || p === i.specPath) ? "rules changed on base"
    : lists.cut ? "base change too long"
    : !i.record || i.record.pr !== i.pr || i.record.profile !== i.profile ||
      i.record.head_sha !== s.before || i.record.verdict !== "approve" ? "no approved record"
    : null;
  let rr: ReReview | null = null;
  let why = reason;
  if (why === null) {
    rr = await prepareReReview(git, i);
    if (!rr.handed) why = rr.reason;
  }
  const mode = why === null ? "scoped" : "full";
  if (mode === "full") rr = i.security ? null : await prepareReReview(git, i);
  const main_update = [
    `This is a stacked update. The pull request was approved on ${s.before}.`,
    `The head then moved only through the scheduler's own merge of ${s.base}, the head of pull request #${s.base_pr}, giving current head ${s.head}. That head is main at ${s.main_sha} plus pull requests that are approved and not yet merged. No fix and no other push came between.`,
    `The pull request's own patch is ${s.patch_unchanged ? "unchanged" : "changed"} (computed using stable patch IDs).`,
    lists.text,
    `Mode: ${mode}${why === null ? "" : ` (${why})`}`,
  ].join("\n\n");
  return { stacked: true, main_update, mode, reason: why, re_review: rr };
}

export async function prepareReview(git: Git, i: ReviewPreparationInput): Promise<ReviewPreparation> {
  if (i.stack) return prepareStacked(git, i, i.stack);
  const u = i.mainUpdate;
  if (!u || u.pr !== i.pr || u.head !== i.head) {
    return { re_review: i.security ? null : await prepareReReview(git, i) };
  }
  // Read paths independently of the presentation, including both sides of renames.
  // Failures propagate rather than silently dropping the handoff or its validation.
  const paths = lines(await git("diff", "--no-renames", "--name-only", "-z", u.base, u.main_sha, "--"));
  const commits = await git("log", "--first-parent", "--format=%h %s", `${u.base}..${u.main_sha}`);
  const status = await git("diff", "--name-status", u.base, u.main_sha, "--");
  const lists = cutMainLists(`Main commits (first parent):\n${commits.trimEnd() || "(none)"}\nMain paths:\n${status.trimEnd() || "(none)"}`);
  let reason: string | null = i.rescue ? "rescue"
    : !u.patch_unchanged ? "patch changed"
    : paths.some((p) => p.startsWith("agents/") || p === "AGENTS.md" || p === i.specPath) ? "rules changed on main"
    : lists.cut ? "main change too long"
    : !i.record || i.record.pr !== i.pr || i.record.profile !== i.profile ||
      i.record.head_sha !== u.approved_head || i.record.verdict !== "approve" ? "no approved record"
    : null;
  let rr: ReReview | null = null;
  if (reason === null) {
    rr = await prepareReReview(git, i);
    if (!rr.handed) reason = rr.reason;
  }
  const mode = reason === null ? "scoped" : "full";
  // Full normal reviews retain the ordinary re-review rules; security gets no
  // record at all outside this narrowly scoped scheduler-owned update.
  if (mode === "full") rr = i.security ? null : await prepareReReview(git, i);
  const main_update = [
    `This pull request was approved on ${u.approved_head} by the ${u.security ? "normal and security reviews" : "normal review"}.`,
    `The head then moved only through the scheduler's own merge of main at ${u.main_sha}, giving current head ${u.head}. No fix and no other push came between.`,
    `The pull request's own patch is ${u.patch_unchanged ? "unchanged" : "changed"} (computed using stable patch IDs).`,
    lists.text,
    `Mode: ${mode}${reason === null ? "" : ` (${reason})`}`,
  ].join("\n\n");
  return { main_update, mode, reason, re_review: rr };
}

/** The path an evidence string names: `<path>:<line>` and `<path>:<first>-<last>` lose their line part. */
const evidencePath = (e: string): string => e.replace(/:\d+(-\d+)?$/, "");

/** Spec 288 AC-1: the same margin around every recorded evidence range. */
export const EVIDENCE_WINDOW = 3;

interface OldHunk { start: number; count: number; added: number }
export interface EvidenceChange { touched: boolean; evidence: string }

/** Git quotes unusual paths using C escapes, including octal bytes for non-ASCII UTF-8. */
function unquotePath(path: string): string {
  if (!path.startsWith('"')) return path;
  const bytes: number[] = [];
  const escapes: Record<string, string> = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" };
  for (const m of path.slice(1, -1).matchAll(/\\([0-7]{1,3}|.)|([^\\]+)/g)) {
    if (m[2] !== undefined) bytes.push(...Buffer.from(m[2]));
    else if (/^[0-7]/.test(m[1]!)) bytes.push(parseInt(m[1]!, 8));
    else bytes.push(...Buffer.from(escapes[m[1]!] ?? m[1]!));
  }
  return Buffer.from(bytes).toString("utf8");
}

/** Kept separate from spec 234's current-head parser: evidence belongs to the old head. */
function oldHunks(diff: string): Map<string, OldHunk[]> {
  const out = new Map<string, OldHunk[]>();
  let file: string | null = null;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) { file = null; inHunk = false; }
    if (!inHunk && line.startsWith("--- ")) {
      const p = unquotePath(line.slice(4).replace(/\t$/, ""));
      file = p === "/dev/null" ? null : p.replace(/^a\//, "");
      if (file) out.set(file, []);
    }
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m && file) {
      inHunk = true;
      out.get(file)!.push({ start: Number(m[1]), count: m[2] === undefined ? 1 : Number(m[2]), added: m[4] === undefined ? 1 : Number(m[4]) });
    }
  }
  return out;
}

/** Spec 288 AC-1, AC-2: check all recorded paths, even those outside the PR, and map untouched lines. */
export async function analyzeEvidence(git: Git, record: ReviewRecord, head: string): Promise<Map<string, EvidenceChange>> {
  const items = [...new Set(record.criteria.flatMap((c) => c.evidence))].filter((e) => e !== "ci" && e !== "pr-description");
  const paths = [...new Set(items.map(evidencePath))];
  const out = new Map<string, EvidenceChange>();
  if (!paths.length) return out;
  try {
    const diff = await git("diff", "-U0", "--no-color", "--no-renames", record.head_sha, head, "--", ...paths);
    const changed = new Set(lines(await git("diff", "--name-only", "-z", "--no-renames", record.head_sha, head, "--", ...paths)));
    const hunks = oldHunks(diff);
    const missing = new Set<string>();
    for (const path of paths) {
      try { await git("cat-file", "-e", `${record.head_sha}:${path}`); }
      catch {
        // Missing evidence is local to that path; an operational failure is not. Confirm absence before proceeding.
        if ((await git("ls-tree", "--name-only", "-z", record.head_sha, "--", path)).length) throw new Error("evidence existence check failed");
        missing.add(path);
      }
    }
    for (const item of items) {
      const path = evidencePath(item);
      const m = /:(\d+)(?:-(\d+))?$/.exec(item);
      const a = Number(m?.[1]), b = Number(m?.[2] ?? m?.[1]);
      const hs = hunks.get(path) ?? [];
      const touched = missing.has(path) || (m
        ? changed.has(path) && (!hs.length || hs.some((h) => h.start <= b + EVIDENCE_WINDOW && h.start + (h.count ? h.count - 1 : 1) >= a - EVIDENCE_WINDOW))
        : [...changed].some((p) => p === path || p.startsWith(`${path.replace(/\/$/, "")}/`)));
      const delta = !touched && m ? hs.filter((h) => h.start < a).reduce((n, h) => n + h.added - h.count, 0) : 0;
      out.set(item, { touched, evidence: m && !touched ? `${path}:${a + delta}${m[2] === undefined ? "" : `-${b + delta}`}` : item });
    }
  } catch {
    // A failed diff must never permit a carry.
    for (const item of items) out.set(item, { touched: true, evidence: item });
  }
  return out;
}

/** Spec 288 AC-3: one ordered decision shared by the prompt, the refusal, and the next record. */
export function decideCriteria(record: ReviewRecord, changes: ReadonlyMap<string, EvidenceChange>): CriterionDecision[] {
  const cited = new Set(record.findings_on_pr.map((f) => f.criterion));
  return record.criteria.map((c): CriterionDecision => {
    let reason: string | undefined;
    if (c.judged === "not_met") reason = "not_met";
    else if (cited.has(c.criterion)) reason = "earlier finding";
    else if (c.evidence.includes("pr-description")) reason = "pr-description";
    else if (c.evidence.includes("ci")) reason = "ci";
    else {
      const touched = c.evidence.find((e) => changes.get(e)?.touched !== false);
      if (touched !== undefined) reason = `${touched} changed`;
    }
    return reason !== undefined
      ? { criterion: c.criterion, may_carry: false, reason }
      : { criterion: c.criterion, may_carry: true, evidence: c.evidence.map((e) => changes.get(e)!.evidence) };
  });
}

/**
 * Spec 228 AC-7: the first way a re-review narrows the judgement, as the reason `review: re-review <what>`, or null.
 * Not applied to a verdict `escalate`.
 */
export function checkReReview(result: ReviewResult, record: ReviewRecord, decisions: CriterionDecision[]): string | null {
  if (result.verdict === "escalate") return null;
  const fail = (what: string): string => `review: re-review ${what}`;
  if (!result.criteria) return fail("result has no criteria");
  const byCriterion = new Map(decisions.map((d) => [d.criterion, d]));
  const earlier = new Map(record.criteria.map((c) => [c.criterion, c]));
  const now = new Map<string, CriterionEntry>(result.criteria.map((c) => [c.criterion, c]));
  for (const c of record.criteria) if (!now.has(c.criterion)) return fail(`leaves out ${c.criterion}`);
  for (const e of result.criteria) {
    if (!e.carried) continue;
    const was = earlier.get(e.criterion);
    if (!was) return fail(`carries ${e.criterion}, which the record does not name`);
    const decision = byCriterion.get(e.criterion);
    if (!decision?.may_carry) return fail(`carries ${e.criterion}, ${decision?.reason ?? "no carry decision"}`);
    if (e.judged !== was.judged) return fail(`carries ${e.criterion}, whose judged differs from the record's ${was.judged}`);
  }
  return null;
}

/**
 * Spec 234 AC-4: the first way a re-review's `earlier_findings` is incomplete or contradicts its findings, as the reason
 * `review: re-review <what>`, or null. Applied after `checkReReview`; not applied to a verdict `escalate`.
 */
export function checkEarlierFindings(result: ReviewResult, record: ReviewRecord): string | null {
  if (result.verdict === "escalate") return null;
  const earlier = record.findings_on_pr;
  const fail = (what: string): string => `review: re-review ${what}`;
  const entries = result.earlier_findings;
  if (!entries) return earlier.length === 0 ? null : fail("result has no earlier_findings");
  for (const e of entries) if (e.finding > earlier.length) return fail(`names earlier finding ${e.finding}, which the record does not hold`);
  const seen = new Set<number>();
  for (const e of entries) {
    if (seen.has(e.finding)) return fail(`names earlier finding ${e.finding} twice`);
    seen.add(e.finding);
  }
  for (let n = 1; n <= earlier.length; n++) if (!seen.has(n)) return fail(`leaves out earlier finding ${n}`);
  const cited = new Set(result.findings_on_pr.map((f) => f.criterion));
  for (const e of entries) {
    const criterion = earlier[e.finding - 1]!.criterion;
    if (!e.settled && !cited.has(criterion)) return fail(`has earlier finding ${e.finding} unsettled with no finding citing ${criterion}`);
  }
  return null;
}

/** A closed range of lines at the current head. */
export type LineRange = readonly [number, number];

/** Spec 234 AC-5: the changed line ranges per file at the current head, from the hunk headers of `git diff -U0`. */
export function parseHunkRanges(diff: string): Map<string, LineRange[]> {
  const out = new Map<string, LineRange[]>();
  let file: string | null = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      const p = line.slice(4).trim();
      file = p === "/dev/null" ? null : p.replace(/^b\//, "");
      if (file && !out.has(file)) out.set(file, []);
      continue;
    }
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m || !file) continue;
    const s = Number(m[1]);
    const c = m[2] === undefined ? 1 : Number(m[2]);
    out.get(file)!.push(c >= 1 ? [s, s + c - 1] : [s, s + 1]);
  }
  return out;
}

export interface FindingCounts {
  findings_repeated: number | null;
  findings_introduced: number | null;
  findings_late: number | null;
  findings_unclassified: number | null;
  earlier_settled: number | null;
  earlier_unsettled: number | null;
}

export const NO_COUNTS: FindingCounts = {
  findings_repeated: null, findings_introduced: null, findings_late: null, findings_unclassified: null, earlier_settled: null, earlier_unsettled: null,
};

/** Spec 234 AC-5: a finding within this many lines of a changed range counts as introduced. */
export const INTRODUCED_WINDOW = 3;

/** Spec 234 AC-5: the pure classification of a re-review's findings. */
export function classifyFindings(result: ReviewResult, record: ReviewRecord, ranges: Map<string, LineRange[]>, filesAtHead: ReadonlySet<string>): FindingCounts {
  const entries = result.earlier_findings;
  const unsettled = new Set<string>();
  for (const e of entries ?? []) {
    const f = record.findings_on_pr[e.finding - 1];
    if (!e.settled && f) unsettled.add(`${f.criterion}\0${f.file}`);
  }
  let repeated = 0, introduced = 0, late = 0, unclassified = 0;
  for (const f of result.findings_on_pr) {
    if (unsettled.has(`${f.criterion}\0${f.file}`)) repeated++;
    else if (!filesAtHead.has(f.file)) unclassified++;
    else if ((ranges.get(f.file) ?? []).some(([a, b]) => f.line >= a - INTRODUCED_WINDOW && f.line <= b + INTRODUCED_WINDOW)) introduced++;
    else late++;
  }
  return {
    findings_repeated: repeated, findings_introduced: introduced, findings_late: late, findings_unclassified: unclassified,
    earlier_settled: entries ? entries.filter((e) => e.settled).length : null,
    earlier_unsettled: entries ? entries.filter((e) => !e.settled).length : null,
  };
}

/** Spec 234 AC-5: the counts for a re-review, or all null when a git call fails. Never throws. */
export async function countFindings(git: Git, result: ReviewResult, record: ReviewRecord, rr: { reviewed_head: string; head: string; paths: string[] }): Promise<FindingCounts> {
  try {
    const files = [...new Set(result.findings_on_pr.map((f) => f.file))];
    const atHead = new Set<string>();
    for (const f of files) {
      try {
        await git("cat-file", "-e", `${rr.head}:${f}`);
        atHead.add(f);
      } catch {
        // Not a file at the head: unclassified.
      }
    }
    const diff = rr.paths.length ? await git("diff", "-U0", "--no-color", rr.reviewed_head, rr.head, "--", ...rr.paths) : "";
    return classifyFindings(result, record, parseHunkRanges(diff), atHead);
  } catch {
    return NO_COUNTS;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Spec 407 AC-1: a review handed no record carried nothing, so an entry of `criteria` without its own `carried` gets
 * `false`. Nothing else changes; an entry that has `carried` with any value is left for the schema to judge.
 */
export function fillCarried(result: unknown): { result: unknown; filled: number } {
  if (!isObject(result) || !Array.isArray(result.criteria)) return { result, filled: 0 };
  let filled = 0;
  const criteria = result.criteria.map((e: unknown) => {
    if (!isObject(e) || Object.hasOwn(e, "carried")) return e;
    filled++;
    return { ...e, carried: false };
  });
  return filled === 0 ? { result, filled } : { result: { ...result, criteria }, filled };
}
