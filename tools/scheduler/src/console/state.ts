import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { readCost } from "../aws/book.ts";
import { readEvidenceFile } from "../hardware/console-evidence.ts";
import type { ActionLog } from "../actions/log.ts";
import type { ParameterStore } from "../parameters/store.ts";
import type { Config } from "../config.ts";
import type { DatabaseSync } from "node:sqlite";
import { openIndex } from "../events/index.ts";
import { validate } from "../schema/validate.ts";
import { ServiceLog } from "../service/log.ts";
import { computeMetrics, type MetricReport } from "../metrics/compute.ts";
import type { MetricDefinition } from "../metrics/definitions.ts";
import { listAgentStates } from "../standing/state.ts";
import { readJsonLines } from "../state/jsonl.ts";
import { listClaims } from "../state/claims.ts";
import { listBlocked } from "../state/blocked.ts";
import type { StatePaths } from "../state/paths.ts";
import { readUsageRecord, type UsageRecord } from "../state/runs.ts";
import type { QuestionLogEntry } from "../state/questions.ts";
import type { StandingDefinition } from "../types.ts";

/** One recorded change with its outcome, a line of `console/changes.jsonl` (spec 051 AC-4). */
export interface ChangeRecord {
  id: number; at: string; by: string; kind: string; args: unknown;
  status: "pending" | "applied" | "refused"; action_id?: string; reason?: string;
}

export interface ConsoleStateContext {
  cfg: Config; paths: StatePaths; parameters: ParameterStore; log: ActionLog;
  registry: Record<string, StandingDefinition>; metrics: Record<string, MetricDefinition>;
  now: () => Date;
  /** Issue titles and classes the tick already fetched; unknown ones read as "". */
  issues?: () => Map<number, { title: string; class: string }>;
  upNext?: () => number[];
  telegramUsername?: () => string | null;
  /** Spec 476 AC-6: the text of a recovery console document (schema `recovery-console`), or null. No caller supplies it. */
  recoveryConsole?: () => string | null | Promise<string | null>;
}

/** Spec 476 AC-6: the most UTF-8 bytes of a recovery console document the snapshot accepts. */
const RECOVERY_CONSOLE_MAX_BYTES = 16384;

/** The snapshot's `recovery` member: the document whole, a refusal, or (no source, or null) nothing. Never throws. */
async function readRecovery(ctx: ConsoleStateContext): Promise<{ read: "ok"; document: unknown } | { read: "refused"; document: null } | null> {
  if (!ctx.recoveryConsole) return null;
  const refused = () => {
    try { new ServiceLog(ctx.paths.serviceLog).write({ kind: "recovery-console-refused" }); } catch { /* logging cannot fail the build */ }
    return { read: "refused" as const, document: null };
  };
  try {
    const text = await ctx.recoveryConsole();
    if (text === null) return null;
    if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > RECOVERY_CONSOLE_MAX_BYTES) return refused();
    const document: unknown = JSON.parse(text);
    if (!validate("recovery-console", document).ok) return refused();
    return { read: "ok", document };
  } catch { return refused(); }
}

const STAGES = ["plan", "implement", "verify", "review", "fix", "merge"];
const DAY = 86_400_000;

export async function readChanges(paths: StatePaths): Promise<ChangeRecord[]> {
  try { return await readJsonLines<ChangeRecord>(paths.consoleChanges); } catch { return []; }
}

/** The options with their cost, the one the question's recommendation names marked (the recommendation is free text, so a label it contains or equals, or "option N"/"N", names it). */
function fromQuestion(q: NonNullable<QuestionLogEntry["question"]>) {
  const rec = (q.recommendation ?? "").toLowerCase();
  const pick = q.options.findIndex((o) => o.label !== "" && rec.includes(o.label.toLowerCase()));
  const num = /^\s*(?:option\s*)?(\d+)\b/i.exec(q.recommendation ?? "");
  const at = pick >= 0 ? pick : num ? Number(num[1]) - 1 : -1;
  return { text: q.question, kind: q.kind, options: q.options.map((o, i) => ({ label: o.label, cost: o.cost, recommended: i === at })) };
}

/** Spec 219 AC-1: how many answered questions the snapshot carries, those answered last. */
export const ANSWERED_QUESTIONS_KEPT = 50;

async function questions(ctx: ConsoleStateContext) {
  let rows: QuestionLogEntry[] = [];
  try { rows = await readJsonLines<QuestionLogEntry>(ctx.paths.questionsLog); } catch { return []; }
  const by = new Map<number, Record<string, unknown>>();
  const user = ctx.telegramUsername?.() ?? null;
  for (const e of rows) {
    const id = e.question_comment_id;
    if (id === undefined) continue;
    const cur = by.get(id) ?? {};
    if (e.event === "asked" || e.event === "sent" || cur.question_comment_id === undefined) {
      if (e.question) Object.assign(cur, fromQuestion(e.question));
      if (cur.asked_at === undefined || e.event === "asked") cur.asked_at = e.at;
    }
    if (e.question && cur.text === undefined) Object.assign(cur, fromQuestion(e.question));
    cur.question_comment_id = id; cur.issue = e.issue;
    if (e.event === "reminded" && cur.status !== "answered") { cur.status = "reminded"; cur.reminded_at = e.at; }
    else if (e.event === "answered") {
      cur.status = "answered"; cur.answered_at = e.at;
      if (e.reply_comment_id !== undefined) cur.decision_url = `https://github.com/${ctx.cfg.repo}/issues/${e.issue}#issuecomment-${e.reply_comment_id}`;
    } else if (cur.status === undefined) cur.status = "open";
    by.set(id, cur);
  }
  // Spec 219 AC-1: every unanswered question, and of the answered ones the ANSWERED_QUESTIONS_KEPT answered last, in log order.
  const answered = [...by.values()].filter((q) => q.status === "answered")
    .sort((a, b) => String(b.answered_at ?? "").localeCompare(String(a.answered_at ?? "")));
  const dropped = new Set(answered.slice(ANSWERED_QUESTIONS_KEPT));
  return [...by.values()].filter((q) => !dropped.has(q)).map((q) => ({
    question_comment_id: q.question_comment_id as number, issue: q.issue as number, kind: (q.kind as string) ?? "other", text: (q.text as string) ?? "",
    options: (q.options as { label: string; cost: string; recommended: boolean }[]) ?? [], asked_at: (q.asked_at as string) ?? "", status: q.status as "open" | "reminded" | "answered",
    ...(q.answered_at ? { answered_at: q.answered_at as string } : {}),
    ...(q.reminded_at ? { reminded_at: q.reminded_at as string } : {}),
    question_url: `https://github.com/${ctx.cfg.repo}/issues/${q.issue}#issuecomment-${q.question_comment_id}`,
    ...(q.decision_url ? { decision_url: q.decision_url as string } : {}),
    ...(user ? { telegram_url: `https://t.me/${user}` } : {}),
  }));
}

/** The chain stages at work; a claim at any other stage (waiting, paused, blocked, done, released, abandoned) is not running. */
const WORKING = new Set(["claimed", "plan", "implement", "verify", "review", "fix", "merge", "spec", "design", "question-check", "no-change-check"]);

type Transition = { at: string; from: string; to: string };
type Status = "done" | "running" | "pending" | "failed";

/**
 * Spec 221: the claim's trail, every `chain.transition` of the issue from the chain's start (its newest transition
 * from `claimed`) on, in the store's order; empty without an index, when it cannot be read, or with no such transition.
 */
function trailOf(db: DatabaseSync | null, issue: number): { trail: Transition[]; start?: string } {
  if (!db) return { trail: [] };
  try {
    const rows = db.prepare("SELECT at, payload FROM events WHERE kind = 'chain.transition' AND issue = ? ORDER BY rowid").all(issue) as { at: string; payload: string }[];
    const all = rows.map((r) => {
      const p = JSON.parse(r.payload) as { from?: unknown; to?: unknown };
      return { at: r.at, from: String(p.from ?? ""), to: String(p.to ?? "") };
    });
    const start = all.findLast((t) => t.from === "claimed");
    if (!start) return { trail: [] };
    // The trail keeps the store's order (spec 221); the summary boundary is exposed beside it (spec 368).
    return { trail: all.filter((t) => Date.parse(t.at) >= Date.parse(start.at)), start: start.at };
  } catch { return { trail: [] }; }
}

/** Spec 221 AC-1: a stage before the running one, from the claim's trail and its runs since the chain's start. */
function pastStatus(name: string, trail: Transition[], runs: UsageRecord[]): Status {
  const lastEntered = (x: string) => trail.findLastIndex((t) => t.to === x);
  const mine = lastEntered(name);
  if (mine < 0) return "pending";
  if (STAGES.slice(0, STAGES.indexOf(name)).some((x) => lastEntered(x) > mine)) return "pending";
  const last = runs.filter((u) => u.stage === name).at(-1);
  if (last && last.outcome !== "ok") return "failed";
  if (name === "verify") {
    const out = trail.findLast((t) => t.from === "verify");
    if (out && out.to !== "review" && out.to !== "merge") return "failed";
  }
  return "done";
}

async function current(ctx: ConsoleStateContext, now: Date, usage: UsageRecord[], db: DatabaseSync | null) {
  const claims = (await listClaims(ctx.paths)).sort((a, b) => a.started_at.localeCompare(b.started_at));
  const titles = ctx.issues?.() ?? new Map();
  const out = [];
  for (const c of claims) {
    const s = c.state;
    if (!WORKING.has(s.stage)) continue;
    const { trail, start } = trailOf(db, c.issue);
    // Spec 368: the summary start is the chain's start, else the claim's own start when history is unavailable.
    const summaryStart = start ?? c.started_at;
    const mine = usage.filter((u) => u.issue === c.issue && Date.parse(u.started_at) >= Date.parse(summaryStart))
      .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
    const track = s.track === "issue" ? null : s.track;
    let stages: { name: string; status: Status }[];
    if (track) stages = [{ name: track, status: "running" }];
    else {
      const asking = s.stage === "question-check" ? (s.askingStage ?? s.conversation?.asking ?? s.resumeStage ?? null) : null;
      const at = s.stage === "claimed" ? 0 : STAGES.indexOf(asking ?? s.stage);
      stages = STAGES.map((name, i) => {
        if (i === at) return { name, status: "running" as const };
        if (i > at) return { name, status: "pending" as const };
        if (trail.length) return { name, status: pastStatus(name, trail, mine) };
        const last = mine.filter((u) => u.stage === name).at(-1);
        return { name, status: last && last.outcome !== "ok" ? ("failed" as const) : ("done" as const) };
      });
    }
    out.push({
      issue: c.issue, title: titles.get(c.issue)?.title ?? "", stage: track ?? s.stage, stages, model: mine.at(-1)?.model ?? "",
      started_at: summaryStart, elapsed_s: Math.max(0, Math.round((now.getTime() - Date.parse(summaryStart)) / 1000)),
      cost_usd: mine.reduce((n, u) => n + (u.cost_usd ?? 0), 0),
      ...(s.pr ? { pr: s.pr.number } : {}),
    });
  }
  return out.map((o, i) => ({ o, i, t: Date.parse(o.started_at) }))
    .sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.o);
}

function tile(report: MetricReport | null, name: string): number | null {
  const m = report?.metrics.find((x) => x.name === name);
  if (!m) return null;
  const complete = m.buckets.slice(0, -1);
  const last = complete[complete.length - 1];
  return last?.value ?? null;
}

/** The event index, opened read-only once for each build (spec 221 AC-3); null when it does not exist or cannot be opened. */
function openEvents(ctx: ConsoleStateContext): DatabaseSync | null {
  if (!existsSync(ctx.paths.eventsIndex)) return null;
  try { return openIndex(ctx.paths, { readOnly: true }); } catch { return null; }
}

function metricsReport(ctx: ConsoleStateContext, now: Date, db: DatabaseSync | null): MetricReport | null {
  if (!db) return null;
  try { return computeMetrics(db, ctx.metrics, { from: new Date(now.getTime() - 52 * 7 * DAY), to: now, includeRetired: true }); } catch { return null; }
}

/** Spec 219 AC-2: the byte size the pushed snapshot is cut to, well under the table item's 400 KB. */
export const SNAPSHOT_MAX_BYTES = 300_000;

/** What `fitSnapshot` removed: entries from each list, and whether the metrics report was dropped. */
export interface Trimmed { questions: number; actions: number; changes: number; metrics: boolean }

interface Fittable {
  questions: { status: string; answered_at?: string }[];
  actions: unknown[]; changes: unknown[]; metrics: unknown;
}

const sizeOf = (v: unknown) => Buffer.byteLength(JSON.stringify(v), "utf8");

/**
 * Spec 219 AC-2: the snapshot unchanged when it is at most `maxBytes` UTF-8 bytes; otherwise cut, in order and only
 * while still over, answered questions (earliest answered first), actions and changes (oldest first), then the metrics
 * report, each step removing the fewest entries that make it fit. A cut snapshot carries `trimmed`, counted in its size.
 * Unanswered questions and every other field are never cut, so the result may still be over (the pusher refuses it).
 */
export function fitSnapshot<T extends Fittable>(snapshot: T, maxBytes = SNAPSHOT_MAX_BYTES): T & { trimmed?: Trimmed } {
  if (sizeOf(snapshot) <= maxBytes) return snapshot;
  const answered = snapshot.questions.map((q, i) => ({ q, i })).filter((x) => x.q.status === "answered")
    .sort((a, b) => (a.q.answered_at ?? "").localeCompare(b.q.answered_at ?? "") || a.i - b.i).map((x) => x.q);
  const t: Trimmed = { questions: 0, actions: 0, changes: 0, metrics: false };
  const make = (): T & { trimmed: Trimmed } => {
    const drop = new Set(answered.slice(0, t.questions));
    return {
      ...snapshot, questions: snapshot.questions.filter((q) => !drop.has(q)), actions: snapshot.actions.slice(t.actions),
      changes: snapshot.changes.slice(t.changes), metrics: t.metrics ? null : snapshot.metrics, trimmed: { ...t },
    };
  };
  const over = () => sizeOf(make()) > maxBytes;
  // Removing one more entry always shrinks the document (an entry and its comma outweigh a count's extra digit), so the fewest is found by bisection.
  const steps: ["questions" | "actions" | "changes", number][] = [["questions", answered.length], ["actions", snapshot.actions.length], ["changes", snapshot.changes.length]];
  for (const [k, n] of steps) {
    if (!over()) return make();
    t[k] = n;
    if (n === 0 || over()) continue;
    let lo = 1, hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      t[k] = mid;
      if (over()) lo = mid + 1; else hi = mid;
    }
    t[k] = lo;
  }
  if (over()) t.metrics = true;
  return make();
}

/** The `console-state` document of spec 051 AC-2, cut to `SNAPSHOT_MAX_BYTES` (spec 219 AC-2). A missing source is null or empty, never an error. */
export async function buildConsoleState(ctx: ConsoleStateContext) {
  return fitSnapshot(await buildFullState(ctx));
}

async function buildFullState(ctx: ConsoleStateContext) {
  const now = ctx.now();
  const db = openEvents(ctx);
  try { return await buildWith(ctx, now, db); } finally { try { db?.close(); } catch { /* closed */ } }
}

async function buildWith(ctx: ConsoleStateContext, now: Date, db: DatabaseSync | null) {
  const report = metricsReport(ctx, now, db);
  const loaded = await loadUsage(ctx);
  const records = loaded.filter((l) => l.mtimeMs >= now.getTime() - 30 * DAY).map((l) => l.record);
  const cur = await current(ctx, now, loaded.map((l) => l.record), db).catch(() => []);
  const cost = await readCost(ctx.paths).catch(() => null);
  const cap = await ctx.parameters.read("aws_cap_usd").then((v) => (typeof v.value === "number" ? v.value : null)).catch(() => null);
  const titles = ctx.issues?.() ?? new Map();
  const states = await listAgentStates(ctx.paths).catch(() => ({}));
  const usage = new Map<string, number>();
  for (const u of records) if (u.run_id.startsWith("standing-")) usage.set(u.stage, (usage.get(u.stage) ?? 0) + (u.cost_usd ?? 0));
  const stored = await ctx.parameters.all().catch(() => ({}));
  const changes = (await readChanges(ctx.paths)).slice(-50);
  const actions = await ctx.log.list().then((r) => r.slice(-200)).catch(() => []);
  const sortedBlocked = (await listBlocked(ctx.paths).catch(() => [])).sort((a, b) => a.since.localeCompare(b.since) || a.issue - b.issue);
  // Spec 538 AC-1: the chains that wait for other issues, in the same order as `blocked`.
  const waiting = sortedBlocked.flatMap((r) => (r.condition.kind !== "issues" ? [] : [{
    issue: r.issue, title: titles.get(r.issue)?.title ?? "", track: r.state.track, since: r.since,
    waits_for: r.condition.issues.map((n) => ({ issue: n, title: titles.get(n)?.title ?? "" })),
    ...(r.pr ? { pr: r.pr.number } : {}), ...(r.ended ? { ended_at: r.ended.at } : {}),
    ...(r.ended?.by === "abandoned" && r.ended.abandoned?.length ? { abandoned: r.ended.abandoned } : {}),
  }]));
  const blocked = sortedBlocked.flatMap((r) => (r.condition.kind === "issues" || !r.pr ? [] : [{
    issue: r.issue, title: titles.get(r.issue)?.title ?? "", track: r.state.track, pr: r.pr.number, since: r.since, kind: r.condition.kind,
    waits_on: r.condition.kind === "main_green" ? r.condition.check : r.condition.kind === "paths" ? r.condition.paths.join(", ") : "test board",
    blocks: r.state.blocked?.blocks ?? 0, ...(r.ended ? { ended_at: r.ended.at } : {}),
  }]));
  const hardware = await readEvidenceFile(ctx.paths.hardwareConsoleEvidence);
  const recovery = await readRecovery(ctx);
  return {
    generated_at: now.toISOString(), repo: ctx.cfg.repo, tick_s: ctx.cfg.poll_interval_s,
    questions: await questions(ctx),
    current: cur,
    next_tick_at: cur.length ? null : new Date(now.getTime() + ctx.cfg.poll_interval_s * 1000).toISOString(),
    up_next: (ctx.upNext?.() ?? []).map((n) => ({ issue: n, title: titles.get(n)?.title ?? "", class: titles.get(n)?.class ?? "" })),
    blocked,
    waiting,
    tiles: {
      merged_per_week: tile(report, "merged_per_week"), issue_to_merge_days: tile(report, "issue_to_merge_days"), rework_per_merge: tile(report, "rework_per_merge"),
      aws: { actual_usd: cost?.actual_usd ?? null, forecast_usd: cost?.forecast_usd ?? null, cap_usd: cap },
    },
    metrics: report as unknown as Record<string, unknown> | null,
    actions: actions as unknown as Record<string, unknown>[],
    agents: Object.keys(ctx.registry).sort().map((name) => {
      const s = (states as Record<string, { last_run: { at: string; outcome: string } | null; next_run: string | null; paused: boolean; paused_by: string | null; summary?: string }>)[name];
      return { name, summary: s?.summary ?? "", last_run: s?.last_run ? { at: s.last_run.at, outcome: s.last_run.outcome } : null, next_run: s?.next_run ?? null, cost_30d_usd: usage.get(name) ?? 0, paused: s?.paused ?? false, paused_by: s?.paused_by ?? null };
    }),
    parameters: Object.values(ctx.parameters.definitions).map((d) => {
      const v = (stored as Record<string, { value: unknown; mode: "auto" | "locked"; set_by: string; at: string }>)[d.name];
      return {
        name: d.name, type: d.type, value: v?.value ?? d.default, mode: v?.mode ?? d.mode,
        ...(typeof d.min === "number" ? { min: d.min } : {}), ...(typeof d.max === "number" ? { max: d.max } : {}),
        description: d.description, at: v?.at ?? null, set_by: v?.set_by ?? null,
      };
    }),
    changes: changes.map((c) => ({ id: c.id, kind: c.kind, args: c.args, at: c.at, status: c.status, ...(c.action_id ? { action_id: c.action_id } : {}), ...(c.reason ? { reason: c.reason } : {}) })),
    // Spec 446 AC-6: the hardware evidence, whole or not at all; `fitSnapshot` never cuts it.
    ...(hardware ? { hardware } : {}),
    // Spec 476 AC-6: the recovery document, whole or not at all; `fitSnapshot` never cuts it.
    ...(recovery ? { recovery } : {}),
  };
}

/** Every readable usage record with its file's modification time; the caller applies any window (the standing agents' 30 days, spec 368 AC-5). */
async function loadUsage(ctx: ConsoleStateContext): Promise<{ record: UsageRecord; mtimeMs: number }[]> {
  let names: string[];
  try { names = (await readdir(ctx.paths.usage)).filter((n) => n.endsWith(".json")); } catch { return []; }
  const out: { record: UsageRecord; mtimeMs: number }[] = [];
  for (const n of names) {
    try {
      const mtimeMs = (await stat(join(ctx.paths.usage, n))).mtimeMs;
      const record = await readUsageRecord(ctx.paths, n.slice(0, -5));
      if (record) out.push({ record, mtimeMs });
    } catch { /* an unreadable record is skipped */ }
  }
  return out;
}
