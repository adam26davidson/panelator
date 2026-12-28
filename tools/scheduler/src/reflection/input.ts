import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { LogEntry } from "../actions/log.ts";
import type { DatabaseSync } from "node:sqlite";
import { CLAIM_LABEL } from "../chain/machine.ts";
import { readDeployRecord } from "../console/source.ts";
import { openIndex } from "../events/index.ts";
import { readTickGaps } from "../events/tick-gaps.ts";
import { designTreeReport } from "../gates/index.ts";
import type { GitHubClient } from "../github/client.ts";
import { computeMetrics, recordSnapshot, weekStart, weeksBetween } from "../metrics/compute.ts";
import type { MetricDefinition } from "../metrics/definitions.ts";
import type { ParameterStore } from "../parameters/store.ts";
import { parseSpec } from "../spec/parse.ts";
import { listAgentStates } from "../standing/state.ts";
import type { StatePaths } from "../state/paths.ts";
import type { StandingDefinition } from "../types.ts";
import { oldestUnsettledAt, pendingCount, readJsonLines, type TriageEntry } from "../filer/input.ts";

const DAY = 86_400_000;
export const FIRST_RUN_DAYS = 28;
const HISTORY_WEEKS = 12;
const HISTORY_DAYS = 183;
const CHARTER = "docs/charter.md";

export interface ReflectionDeps {
  paths: StatePaths;
  gh: Pick<GitHubClient, "listIssues" | "issue">;
  botLogin: string;
  parameters: ParameterStore;
  metrics: Record<string, MetricDefinition>;
  agentsDir: string;
  /** The names of the agents whose output is a reflection result: their plans are `previous_plans`. */
  reflectionAgents: string[];
  now: () => Date;
  /** Spec 324: the `console` block's URL and client id and the service's check; absent means no console is configured. */
  console?: { url: string; clientId: string; check?: () => Promise<CheckResult> };
  log?: (rec: Record<string, unknown>) => void;
}

/** What `checkConsole` returns (spec 129 AC-4). */
export interface CheckResult { ok: boolean; lines: string[] }

interface Row { id: string; at: string; kind: string; issue: number | null; run_id: string | null; agent: string | null; payload: any }
const rows = (db: DatabaseSync, sql: string, ...args: (string | number)[]): Row[] =>
  (db.prepare(sql).all(...args) as unknown as (Omit<Row, "payload"> & { payload: string })[]).map((r) => ({ ...r, payload: r.payload ? JSON.parse(r.payload) : {} }));

/** The start of the period: the agent's last successful run, or 28 days back on the first run. */
export function periodStart(lastSuccess: string | null, now: Date): Date {
  return lastSuccess ? new Date(lastSuccess) : new Date(now.getTime() - FIRST_RUN_DAYS * DAY);
}

interface PlanEvent { at: string; agent: string; plan: { title: string; items?: { existing_issue?: number; title?: string; body?: string }[] }; plan_key: string; plan_issue: number; filed: number[]; deferred?: { title: string; why: string }[] }
const planEvents = (db: DatabaseSync, since?: string): PlanEvent[] =>
  rows(db, "SELECT * FROM events WHERE kind = 'reflection.plan' AND at >= ? ORDER BY at", since ?? "").map((e) => ({ ...e.payload, at: e.at, agent: e.agent ?? "" }));

/** Where an issue a plan filed stands: from GitHub (state, labels) and the merge events. */
export async function fate(d: Pick<ReflectionDeps, "gh">, db: DatabaseSync, issue: number): Promise<Record<string, unknown>> {
  const merge = rows(db, "SELECT * FROM events WHERE kind = 'merge' AND json_extract(payload, '$.pr_type') IS NULL AND issue = ? ORDER BY at LIMIT 1", issue)[0];
  const last = rows(db, "SELECT * FROM events WHERE kind = 'issue.released' AND issue = ? AND json_extract(payload, '$.reason') = 'abandoned' ORDER BY at DESC LIMIT 1", issue)[0];
  const since = last ? { last_abandoned_at: last.at } : {};
  const s = await d.gh.issue(issue);
  if (merge) return { issue, state: "merged", pr: merge.payload.pr, ...since };
  if (s?.labels.includes("abandoned")) return { issue, state: "abandoned", ...since };
  if (s?.state === "closed") return { issue, state: s.pullRequests.length ? "merged" : "closed", ...(s.pullRequests.length ? { pr: s.pullRequests[0] } : {}), ...since };
  return { issue, state: s?.labels.includes(CLAIM_LABEL) ? "in progress" : "open", ...since };
}
async function planWithFates(d: Pick<ReflectionDeps, "gh">, db: DatabaseSync, p: PlanEvent) {
  const pointed = [...new Set((p.plan.items ?? []).flatMap((i) => (i.existing_issue === undefined ? [] : [i.existing_issue])))];
  const filed = [], pointed_at = [];
  // Events recorded before spec 180 also list the pointed-at issues in `filed`.
  for (const n of p.filed) if (!pointed.includes(n)) filed.push(await fate(d, db, n));
  for (const n of pointed) pointed_at.push(await fate(d, db, n));
  return { agent: p.agent, plan_key: p.plan_key, at: p.at, plan_issue: p.plan_issue, title: p.plan.title, plan: p.plan, filed, pointed_at, deferred: p.deferred ?? [] };
}

const hours = (from: string, to: string): number => Math.round(((Date.parse(to) - Date.parse(from)) / 3_600_000) * 100) / 100;

/** Spec 229 AC-5: one entry per `block.started`, with its end (the first `block.ended` before the next block) and its re-claim. */
function blocksOf(ev: Row[]) {
  const starts = ev.filter((e) => e.kind === "block.started");
  return starts.map((e, i) => {
    const next = starts[i + 1];
    const before = (x: Row) => !next || x.at < next.at;
    const ended = ev.find((x) => x.kind === "block.ended" && x.at >= e.at && before(x));
    const reclaimed = ended ? ev.find((x) => x.kind === "issue.claimed" && x.at >= ended.at && before(x)) : undefined;
    const p = e.payload;
    return {
      started_at: e.at, kind: p.kind ?? null, reason: p.reason ?? null, check: p.check ?? null, paths: p.paths ?? null, source: p.source ?? null,
      cause: p.cause ?? null, ends_when: p.ends_when ?? null, ended_at: ended?.at ?? null, by: ended?.payload.by ?? null, reclaimed_at: reclaimed?.at ?? null,
      blocked_hours: ended ? hours(e.at, ended.at) : null, slot_wait_hours: ended && reclaimed ? hours(ended.at, reclaimed.at) : null,
    };
  });
}

/** One issue's timeline from its events (AC-5 `issues`). */
export function timeline(db: DatabaseSync, issue: number) {
  const ev = rows(db, "SELECT * FROM events WHERE issue = ? ORDER BY at, rowid", issue);
  const of = (k: string) => ev.filter((e) => e.kind === k);
  // Spec 253 AC-3: the cost of a run is its latest correction's, when it has one.
  const corrected = new Map<string, number>();
  for (const e of of("run.cost_corrected")) if (typeof e.payload.cost_usd === "number") corrected.set(String(e.payload.run_id ?? e.run_id), e.payload.cost_usd);
  const runs = of("run.ended").map((e) => ({ at: e.at, run_id: e.run_id, stage: e.payload.stage, model: e.payload.model, outcome: e.payload.outcome, cost_usd: (e.run_id !== null && e.run_id !== undefined ? corrected.get(e.run_id) : undefined) ?? e.payload.cost_usd ?? 0,
    ...(e.payload.cost_estimated === true ? { cost_estimated: true as const } : {}), ...(e.payload.timeout ? { timeout: e.payload.timeout } : {}) }));
  return {
    issue,
    eligible_at: of("issue.eligible")[0]?.at ?? null,
    claimed_at: of("issue.claimed").map((e) => e.at),
    released: of("issue.released").map((e) => ({ at: e.at, reason: e.payload.reason })),
    transitions: of("chain.transition").map((e) => ({ at: e.at, from: e.payload.from, to: e.payload.to, event: e.payload.event, ...(e.payload.failed_checks ? { failed_checks: e.payload.failed_checks, failed_step: e.payload.failed_step ?? null } : {}), ...(e.payload.cause !== undefined ? { cause: e.payload.cause } : {}), ...(e.payload.reason !== undefined ? { reason: e.payload.reason } : {}), ...(e.payload.space !== undefined ? { space: e.payload.space } : {}) })),
    blocks: blocksOf(ev),
    merges: of("merge").map((e) => ({ at: e.at, pr: e.payload.pr ?? null, pr_type: e.payload.pr_type ?? null })),
    merge_refusals: of("merge.refused").map((e) => ({ at: e.at, ...e.payload })),
    main_updates: of("merge.main_update").map((e) => ({ at: e.at, ...e.payload })),
    merge_holds: of("merge.hold").map((e) => ({ at: e.at, ...e.payload })),
    merge_stacks: of("merge.stack").map((e) => ({ at: e.at, ...e.payload })),
    runs,
    reviews: of("review.result").map((e) => ({ at: e.at, pr: e.payload.pr ?? null, head_sha: e.payload.head_sha ?? null, verdict: e.payload.verdict, findings: e.payload.findings, security: e.payload.security,
      re_review: e.payload.re_review ?? null, repeated: e.payload.findings_repeated ?? null, introduced: e.payload.findings_introduced ?? null,
      late: e.payload.findings_late ?? null, unclassified: e.payload.findings_unclassified ?? null, earlier_unsettled: e.payload.earlier_unsettled ?? null })),
    questions: of("question").map((e) => ({ at: e.at, event: e.payload.event, stage: e.payload.asking_stage })),
    pauses: ev.filter((e) => e.kind === "pause.started" || e.kind === "pause.ended").map((e) => ({ at: e.at, kind: e.kind, stage: e.payload.stage })),
    total_cost_usd: runs.reduce((s, r) => s + r.cost_usd, 0),
  };
}

/** Questions sent and not answered (design section 3), matched by the recorded question comment id. */
export function openQuestions(db: DatabaseSync) {
  const q = rows(db, "SELECT * FROM events WHERE kind = 'question' ORDER BY at, rowid");
  const contacts = rows(db, "SELECT * FROM events WHERE kind = 'maintainer.contact' AND (json_extract(payload, '$.kind') = 'question' OR (json_extract(payload, '$.kind') IN ('credential', 'funds', 'first_contact') AND json_extract(payload, '$.label') = 'request'))");
  return q
    .filter((e) => e.payload.event === "sent")
    .filter((e) => !q.some((a) => a.payload.event === "answered" && a.issue === e.issue && a.payload.question_comment_id === e.payload.question_comment_id && a.at >= e.at))
    .map((e) => ({
      issue: e.issue, stage: String(e.payload.asking_stage), sent_at: e.at,
      question: String(contacts.find((c) => c.issue === e.issue && c.payload.question_comment_id === e.payload.question_comment_id)?.payload.text
        || q.filter((a) => a.issue === e.issue && a.payload.event === "asked" && a.at <= e.at).at(-1)?.payload.question?.question || ""),
    }));
}

/** Spec 475 AC-4: groups non-log contacts using the same selection as `contactsByWeek` and the weekly contacts metric. */
export function groupContacts(db: DatabaseSync, from: string, to: string) {
  const groups = new Map<string, { kind: string; label: string; count: number; first: string; last: string; examples: string[]; recurring: boolean }>();
  for (const e of rows(db, "SELECT * FROM events WHERE kind = 'maintainer.contact' AND coalesce(json_extract(payload, '$.channel'), '') <> 'log' AND at >= ? AND at < ? ORDER BY at", from, to)) {
    const key = `${e.payload.kind}\u0000${e.payload.label}`;
    const g = groups.get(key) ?? { kind: String(e.payload.kind), label: String(e.payload.label), count: 0, first: e.at, last: e.at, examples: [] as string[], recurring: false };
    g.count++; g.last = e.at;
    if (g.examples.length < 3 && e.payload.text) g.examples.push(String(e.payload.text));
    g.recurring = g.count >= 2;
    groups.set(key, g);
  }
  return [...groups.values()];
}

/**
 * Spec 372 AC-3: per week of the metrics report's range, the recorded non-log maintainer contacts and their count per exact label.
 * The selection and the bucket are those of agents/metrics/maintainer_contacts_per_week.yaml. A record with no label counts under "".
 */
export function contactsByWeek(db: DatabaseSync, from: Date, to: Date) {
  const found = db.prepare(`SELECT date(at, 'weekday 0', '-6 days') AS bucket, coalesce(json_extract(payload, '$.label'), '') AS label, count(*) AS count FROM events WHERE kind = 'maintainer.contact' AND coalesce(json_extract(payload, '$.channel'), '') <> 'log' AND at >= :from AND at < :to GROUP BY bucket, label ORDER BY bucket, label`).all({ from: from.toISOString(), to: to.toISOString() }) as { bucket: string; label: string; count: number }[];
  return weeksBetween(from, to).map((bucket) => {
    const by_label = found.filter((r) => r.bucket === bucket).map((r) => ({ label: r.label, count: r.count }));
    return { bucket, count: by_label.reduce((n, l) => n + l.count, 0), by_label };
  });
}

/** Per month: questions sent, answered, decided by the agent, and the median hours from sent to answered. */
export function questionOutcomes(db: DatabaseSync, since: string) {
  const months = new Map<string, { month: string; sent: number; answered: number; decide_yourself: number; hours: number[] }>();
  const m = (at: string) => { const k = at.slice(0, 7); const v = months.get(k) ?? { month: k, sent: 0, answered: 0, decide_yourself: 0, hours: [] }; months.set(k, v); return v; };
  const sentAt = new Map<string, string>();
  for (const e of rows(db, "SELECT * FROM events WHERE kind = 'question' AND at >= ? ORDER BY at, rowid", since)) {
    const key = `${e.issue}:${e.payload.question_comment_id ?? e.payload.asking_stage}`;
    if (e.payload.event === "sent") { m(e.at).sent++; sentAt.set(key, e.at); }
    else if (e.payload.event === "checked" && e.payload.verdict === "decide_yourself") m(e.at).decide_yourself++;
    else if (e.payload.event === "answered") {
      const s = sentAt.get(key);
      const v = m(s ?? e.at); v.answered++;
      if (s) { v.hours.push((Date.parse(e.at) - Date.parse(s)) / 3_600_000); sentAt.delete(key); }
    }
  }
  return [...months.values()].map(({ hours, ...v }) => {
    const h = [...hours].sort((a, b) => a - b);
    return { ...v, median_hours_to_answer: h.length ? (h[Math.floor((h.length - 1) / 2)]! + h[Math.floor(h.length / 2)]!) / 2 : null };
  });
}

interface Adding { hash: string | null; pr: number | null; issue: number | null; code: boolean }
const NONE: Adding = { hash: null, pr: null, issue: null, code: false };
const gitOut = (repo: string, args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/**
 * The oldest commit that added `path` (spec 202): its hash, the PR its squash subject ends with `(#<pr>)`,
 * the issue a scheduler subject names before it, and whether it changed a path outside `specs/` and `docs/`.
 * A failing git command gives no subject, no hash and no code.
 */
function adding(repo: string, path: string): Adding {
  let line: string;
  try {
    line = gitOut(repo, ["log", "--diff-filter=A", "--format=%H %s", "--", path]).trim().split("\n").at(-1) ?? "";
  } catch { return NONE; }
  const m = /^([0-9a-f]{40}) (.*)$/.exec(line);
  if (!m) return NONE;
  const [, hash, subject] = m as unknown as [string, string, string];
  const pr = /\(#(\d+)\)\s*$/.exec(subject);
  const issue = /\bissue #(\d+)\)\s*\(#\d+\)\s*$/.exec(subject);
  let code = false;
  try {
    code = gitOut(repo, ["show", "--name-only", "--format=", hash]).split("\n").some((f) => f.trim() !== "" && !f.startsWith("specs/") && !f.startsWith("docs/"));
  } catch { /* no code */ }
  return { hash, pr: pr ? Number(pr[1]) : null, issue: issue ? Number(issue[1]) : null, code };
}

/** The status paragraph's `for issue(s) #<n>`: from the `Status:` line to the first empty or `Class:` line. */
function statusIssue(text: string): number | null {
  const lines = text.split("\n");
  const from = lines.findIndex((l) => l.startsWith("Status:"));
  if (from < 0) return null;
  const para: string[] = [];
  for (const l of lines.slice(from)) {
    if (para.length && (l.trim() === "" || l.startsWith("Class:"))) break;
    para.push(l);
  }
  const m = /\bfor issues? #(\d+)/i.exec(para.join(" "));
  return m ? Number(m[1]) : null;
}

async function designTree(root: string, db: DatabaseSync, issues: Awaited<ReturnType<GitHubClient["listIssues"]>>, botLogin: string, gh: ReflectionDeps["gh"]) {
  const designs = [...designTreeReport(root, { issues, botLogin })].map(([path, entries]) => ({
    path,
    children: entries.map((e) => e.kind === "file"
      ? { kind: "file" as const, path: e.path!, exists: e.exists ?? false }
      : { kind: "planned" as const, slug: e.slug!, title: e.title ?? e.slug!, issue: e.recordedIssue ?? null, done: e.done ?? false, dead: e.dead ?? false }),
  }));
  const merges = rows(db, "SELECT * FROM events WHERE kind = 'merge'");
  const completing = merges.filter((m) => m.payload.pr_type === undefined || m.payload.pr_type === null);
  const open = new Set(issues.filter((i) => i.state === "open").map((i) => i.number));
  // One GitHub question per issue in a build (spec 202 AC-2); a throw reads as no state.
  const asked = new Map<number, Promise<Awaited<ReturnType<ReflectionDeps["gh"]["issue"]>>>>();
  const ask = (n: number) => {
    if (!asked.has(n)) asked.set(n, (async () => { try { return await gh.issue(n); } catch { return null; } })());
    return asked.get(n)!;
  };
  const specs: { path: string; status: string | null; issue: number | null; implemented: boolean | null }[] = [];
  const dir = join(root, "specs");
  for (const name of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const path = `specs/${name}/spec.md`;
    if (!existsSync(join(root, path))) continue;
    const text = readFileSync(join(root, path), "utf8");
    const add = adding(root, path);
    // The issue: the adding commit's subject, a merge event of the adding PR, then the status paragraph (spec 202 AC-1).
    const byPr = add.pr === null ? undefined : merges.find((m) => m.payload.pr === add.pr)?.issue;
    const issue: number | null = add.issue ?? byPr ?? statusIssue(text);
    let implemented: boolean | null = null;
    if (issue !== null) {
      // A merge for the issue other than the adding PR, the build carried by the adding commit, then GitHub (AC-2).
      implemented = completing.some((m) => m.issue === issue && m.payload.pr !== add.pr) || add.code;
      if (!implemented && !open.has(issue)) {
        const s = await ask(issue);
        implemented = s !== null && s.state === "closed" && s.stateReason === "completed" && s.pullRequests.some((p) => p !== add.pr);
      }
    }
    specs.push({ path, status: parseSpec(text).status ?? null, issue, implemented });
  }
  return { designs, specs };
}

/** Spec 324 AC-3: one run of the check; a failure is logged and never stops the input. */
async function runCheck(d: ReflectionDeps, check: () => Promise<CheckResult>) {
  let ok = false;
  let lines: string[] = [];
  try {
    const r = await check();
    ok = r.ok;
    lines = r.lines.filter((l) => l.startsWith("failed"));
  } catch (e) {
    lines = [(e as Error).message];
  }
  const at = d.now().toISOString();
  if (!ok) d.log?.({ kind: "console", status: "check-failed", lines });
  return { at, ok };
}

/** Spec 324 AC-2: the console as deployed, beside the console of the worktree at `root`, which is `origin/main`. */
async function consoleOf(d: ReflectionDeps, c: NonNullable<ReflectionDeps["console"]>, root: string) {
  const record = await readDeployRecord(d.paths.consoleDeploy);
  const rev = (name: string): string | null => {
    try { return gitOut(root, ["rev-parse", name]).trim(); } catch { return null; }
  };
  const main = rev("HEAD");
  const tree = main === null ? null : rev(`${main}:console`);
  const check = c.check ? await runCheck(d, c.check) : null;
  return {
    url: c.url,
    deployed_commit: record?.commit ?? null,
    main_commit: main,
    behind_main: record && tree !== null ? record.console_tree !== tree : null,
    last_check_at: check?.at ?? null,
    last_check_ok: check?.ok ?? null,
  };
}

/**
 * The reflection input of spec 028 AC-5, for the period from `from` to now. Records the run's `metrics.snapshot`.
 * `root` is the repository the agent reads (its fresh worktree).
 */
export async function buildReflectionInput(d: ReflectionDeps, def: StandingDefinition, runId: string, from: Date, root: string) {
  const now = d.now();
  const db = openIndex(d.paths, { readOnly: true });
  try {
    const f = from.toISOString(), t = now.toISOString();
    const metricsFrom = new Date(from.getTime() - HISTORY_WEEKS * 7 * DAY);
    const metrics = computeMetrics(db, d.metrics, { from: metricsFrom, to: now, today: now });
    await recordSnapshot(d.paths, metrics, { agent: def.name, run_id: runId });
    const byKind: Record<string, number> = {}, byWeek: Record<string, Record<string, number>> = {};
    for (const r of db.prepare("SELECT kind, at FROM events WHERE at >= ? AND at < ?").all(f, t) as { kind: string; at: string }[]) {
      byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
      const week = (byWeek[weekStart(Date.parse(r.at))] ??= {});
      week[r.kind] = (week[r.kind] ?? 0) + 1;
    }
    // Spec 517 AC-5: the period's transitions into `waiting`, counted by cause.
    const postponements = { by_cause: {} as Record<string, number>, by_week: {} as Record<string, Record<string, number>> };
    for (const r of rows(db, "SELECT * FROM events WHERE kind = 'chain.transition' AND json_extract(payload, '$.to') = 'waiting' AND at >= ? AND at < ?", f, t)) {
      const cause = typeof r.payload.cause === "string" ? r.payload.cause : "unknown";
      postponements.by_cause[cause] = (postponements.by_cause[cause] ?? 0) + 1;
      const week = (postponements.by_week[weekStart(Date.parse(r.at))] ??= {});
      week[cause] = (week[cause] ?? 0) + 1;
    }
    // Complete and in issue order: no LIMIT and no cap, so a period grown after failed runs drops nothing (AC-5).
    const numbers = (db.prepare(`SELECT DISTINCT issue FROM events WHERE issue IS NOT NULL AND issue > 0 AND at >= ? AND at < ? AND (kind = 'merge' OR kind = 'merge.refused' OR kind = 'merge.main_update' OR kind = 'pause.started' OR kind = 'block.started' OR (kind = 'issue.released' AND json_extract(payload, '$.reason') = 'abandoned')) ORDER BY issue`).all(f, t) as { issue: number }[]).map((r) => r.issue);
    const agents: Record<string, unknown> = {};
    for (const [name, s] of Object.entries(await listAgentStates(d.paths))) agents[name] = { last_run: s.last_run, next_run: s.next_run, paused: s.paused, failures: s.failures };
    const plans = planEvents(db);
    const previous: unknown[] = [];
    for (const a of d.reflectionAgents) { const last = plans.filter((p) => p.agent === a).at(-1); if (last) previous.push(await planWithFates(d, db, last)); }
    // Spec 239 AC-4: per issue, the items of the plans of the last 30 days that pointed at it, oldest first.
    const pointedSince = new Date(now.getTime() - 30 * DAY).toISOString();
    const pointedBy = (n: number) => planEvents(db, pointedSince).filter((p) => p.at < t).flatMap((p) => (p.plan.items ?? []).filter((i) => i.existing_issue === n).map((i) => ({ agent: p.agent, at: p.at, plan_issue: p.plan_issue, plan_key: p.plan_key, item_title: i.title ?? "", item_body: i.body ?? "" })));
    const triage = await readJsonLines<TriageEntry>(d.paths.findingsTriage);
    const queue = await readJsonLines<unknown>(d.paths.findingsQueue, { positional: true });
    let cursor = 0;
    try { cursor = JSON.parse(readFileSync(d.paths.findingsCursor, "utf8")).line ?? 0; } catch { /* none yet */ }
    const outcomes: Record<string, number> = {};
    for (const r of rows(db, "SELECT * FROM events WHERE kind = 'finding.triaged' AND at >= ? AND at < ?", f, t)) outcomes[r.payload.outcome] = (outcomes[r.payload.outcome] ?? 0) + 1;
    const issues = await d.gh.listIssues({ state: "all", labelEvents: false });
    const parameters = await d.parameters.all();
    const input: Record<string, unknown> & { metrics: typeof metrics } = {
      period: { from: f, to: t }, agent: def.name, parameters, agents, metrics,
      events_summary: { by_kind: byKind, by_week: byWeek, postponements },
      issues: numbers.map((n) => timeline(db, n)),
      open_questions: openQuestions(db),
      previous_plans: previous,
      open_bot_issues: issues.filter((i) => i.state === "open" && i.author === d.botLogin).map((i) => ({ number: i.number, title: i.title, labels: i.labels, age_days: Math.floor((now.getTime() - Date.parse(i.createdAt)) / DAY), pointed_by: pointedBy(i.number) })),
      findings_pending: { queued: pendingCount(queue, cursor, triage), triage_by_outcome: outcomes, ...oldestPending(queue, cursor, triage, now) },
      // Spec 342 AC-7: when no tick ran and when no chain moved, over the period (not the longer metrics history).
      ...(await readTickGaps(d.paths, db, { from: f, to: t })),
    };
    if (def.actions.includes("set_parameter")) input.open_parameter_changes = await openParameterChanges(d.paths, def.name, parameters);
    if (def.name === "delivery-reflection") input.design_tree = await designTree(root, db, issues, d.botLogin, d.gh);
    if (def.name === "charter-reflection") {
      const text = existsSync(join(root, CHARTER)) ? readFileSync(join(root, CHARTER), "utf8") : "";
      input.charter = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p, i) => ({ n: i + 1, text: p }));
      const view = d.console ? await consoleOf(d, d.console, root) : null;
      input.console = view;
      input.console_available = Boolean(d.console?.url && d.console.clientId && view?.last_check_ok === true);
      input.maintainer_contacts = groupContacts(db, f, t);
      input.maintainer_contacts_by_week = contactsByWeek(db, metricsFrom, now);
    }
    if (def.name === "meta-reflection") {
      const since = new Date(now.getTime() - HISTORY_DAYS * DAY).toISOString();
      const dir = join(d.agentsDir, "metrics");
      input.metric_definitions = (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".yaml")).sort() : []).map((n) => ({ file: `agents/metrics/${n}`, text: readFileSync(join(dir, n), "utf8") }));
      input.snapshots = rows(db, "SELECT * FROM events WHERE kind = 'metrics.snapshot' AND at >= ? ORDER BY at", since).map((e) => ({ at: e.at, agent: e.agent, report: e.payload }));
      input.all_plans = [];
      for (const p of planEvents(db, since)) (input.all_plans as unknown[]).push(await planWithFates(d, db, p));
      input.question_outcomes = questionOutcomes(db, since);
    }
    return input;
  } finally {
    db.close();
  }
}

/** Spec 385 AC-9: the earliest waiting record's own timestamp and its age in days (one decimal) at `now`. */
function oldestPending(queue: unknown[], cursor: number, triage: TriageEntry[], now: Date): { oldest_queued_at: string | null; oldest_age_days: number | null } {
  const at = oldestUnsettledAt(queue, cursor, triage);
  return { oldest_queued_at: at, oldest_age_days: at === null ? null : Math.round((now.getTime() - Date.parse(at)) / DAY * 10) / 10 };
}

/**
 * Spec 574 AC-1: the agent's own applied `set_parameter` changes whose value still holds, from the whole action log.
 * A change by anyone else takes a parameter out of the agent's hands; a change that sets an earlier value back closes
 * that entry and every later one.
 */
async function openParameterChanges(paths: StatePaths, agent: string, parameters: Record<string, { value: unknown; set_by: string }>) {
  const log = await readJsonLines<LogEntry>(paths.actionsLog);
  const history = await readJsonLines<{ name: string; field: string; actor: string; at: string }>(paths.parametersHistory);
  const outside = new Map<string, string>();
  for (const h of history) if (h.field === "value" && h.actor !== agent && h.at > (outside.get(h.name) ?? "")) outside.set(h.name, h.at);
  const stacks = new Map<string, LogEntry[]>();
  for (const r of log) {
    if (r.kind !== "set_parameter" || r.agent !== agent || r.status !== "applied") continue;
    const name = r.args.name as string;
    if (r.at < (outside.get(name) ?? "")) continue;
    const stack = stacks.get(name) ?? [];
    stacks.set(name, stack);
    const i = stack.findIndex((e) => isDeepStrictEqual(r.args.value, e.undo?.args.value));
    if (i >= 0) stack.length = i; else stack.push(r);
  }
  const out: { action_id: string; at: string; run_id: string; parameter: string; from: unknown; to: unknown; current: unknown; why: string }[] = [];
  for (const [name, stack] of stacks) {
    const cur = parameters[name];
    if (!cur || cur.set_by !== agent) continue;
    for (const r of stack) out.push({ action_id: r.id, at: r.at, run_id: r.run_id, parameter: name, from: r.undo?.args.value, to: r.args.value, current: cur.value, why: r.why });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
