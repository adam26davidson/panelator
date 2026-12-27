import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { writeJsonAtomic } from "../credentials/check.ts";
import { record } from "../events/store.ts";
import { fitMessage } from "../notify/telegram.ts";
import type { Notifier } from "../notify/types.ts";
import { validate } from "../schema/validate.ts";
import type { StatePaths } from "../state/paths.ts";
import type { TelegramChannel } from "../telegram/channel.ts";
import type { Keyboard } from "../telegram/client.ts";
import { scopeFix, type ScopeFound, type ScopeResult } from "./scope.ts";

/** Spec 281 AC-2: the record of the latest wider-scope question and the maintainer's decision about it. */
export interface ScopeAsked { found: ScopeFound; at: string; message_id: number | null }
export interface ScopeDecision { found: ScopeFound; until: string | null; until_issue: number | null; recorded_at: string; by: "telegram" | "command" }
export interface ScopeRecord { asked: ScopeAsked | null; decision: ScopeDecision | null }
type Log = (rec: Record<string, unknown>) => void;

export const EMPTY_RECORD: ScopeRecord = { asked: null, decision: null };

export async function readScopeRecord(paths: StatePaths, log?: Log): Promise<ScopeRecord> {
  let raw: string;
  try {
    raw = await readFile(paths.contactsScope, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { ...EMPTY_RECORD };
    log?.({ kind: "contact-scope-record-unreadable", error: (e as Error).message });
    return { ...EMPTY_RECORD };
  }
  try {
    const v = JSON.parse(raw) as unknown;
    const ok = validate("contact-scope", v);
    if (!ok.ok) throw new Error(ok.errors.join("; "));
    return v as ScopeRecord;
  } catch (e) {
    log?.({ kind: "contact-scope-record-unreadable", error: (e as Error).message });
    return { ...EMPTY_RECORD };
  }
}

export async function writeScopeRecord(paths: StatePaths, rec: ScopeRecord): Promise<void> {
  const v = validate("contact-scope", rec);
  if (!v.ok) throw new Error(`invalid contact-scope record: ${v.errors.join("; ")}`);
  await writeJsonAtomic(paths.contactsScope, rec);
}

const canonical = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
};
export const sameScope = (a: ScopeFound, b: ScopeFound): boolean => canonical(a) === canonical(b);
/** The first 8 hex digits of the SHA-256 of the canonical JSON of `found`: the button's `<k>`. */
export const scopeKey = (found: ScopeFound): string => createHash("sha256").update(canonical(found)).digest("hex").slice(0, 8);

export const utcDate = (d: Date): string => d.toISOString().slice(0, 10);
export const validDate = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && utcDate(d) === s;
};
export const plusDays = (d: Date, n: number): string => utcDate(new Date(d.getTime() + n * 86_400_000));

export const termText = (d: Pick<ScopeDecision, "until" | "until_issue">): string => (d.until ? `until ${d.until}` : `until issue #${d.until_issue} closes`);

/** Read-only --check-auth output: the decision explains silence, never changes the verdict. */
export function formatScopeAuthLine(result: ScopeResult, repo: string, rec: ScopeRecord, expected: string[] = [repo]): string {
  if (result.status === "ok") return expected.length > 1 ? `installation scope ok (no repository but ${expected.join(" and ")})` : `installation scope ok (${repo} only)`;
  const kept = result.found && rec.decision && sameScope(rec.decision.found, result.found) ? rec.decision : null;
  return `installation scope FAILED: ${result.reason}; ${kept ? `kept by the maintainer's decision of ${kept.recorded_at} ${termText(kept)}` : scopeFix(expected)}`;
}

type TermGh = { issue(n: number): Promise<{ state: "open" | "closed" } | null> };

/** Spec 281 AC-3: whether the decision's term holds. A lookup that fails other than as the rule says holds the term for this judgement. */
export async function termHolds(d: ScopeDecision, ctx: { now: Date; gh: TermGh; log: Log }): Promise<boolean> {
  if (d.until) return utcDate(ctx.now) <= d.until;
  try {
    const issue = await ctx.gh.issue(d.until_issue!);
    return issue !== null && issue.state === "open";
  } catch (e) {
    if ((e as { status?: number }).status === 410) return false;
    ctx.log({ kind: "contact-scope-term-unchecked", issue: d.until_issue, error: (e as Error).message });
    return true;
  }
}

export function keepDecision(found: ScopeFound, term: { until: string | null; until_issue: number | null }, by: "telegram" | "command", now: Date): ScopeDecision {
  return { found, until: term.until, until_issue: term.until_issue, recorded_at: now.toISOString(), by };
}

export type ParsedAnswer =
  | { kind: "narrowed" }
  | { kind: "keep"; until: string | null; until_issue: number | null }
  | { kind: "invalid" };

/** Spec 281 AC-5: the text of a reply. A date in the past or not a date is invalid, as is a number that is not a positive integer. */
export function parseAnswer(text: string, now: Date): ParsedAnswer {
  const t = text.trim();
  const first = t.split(/\s+/)[0]?.toLowerCase().replace(/[.!]$/, "");
  if (first === "narrowed" || first === "done") return { kind: "narrowed" };
  const date = /^keep until (\d{4}-\d{2}-\d{2})$/i.exec(t);
  if (date) return validDate(date[1]!) && date[1]! >= utcDate(now) ? { kind: "keep", until: date[1]!, until_issue: null } : { kind: "invalid" };
  const issue = /^keep until #(\d+)$/i.exec(t);
  if (issue && Number.isSafeInteger(Number(issue[1])) && Number(issue[1]) > 0) return { kind: "keep", until: null, until_issue: Number(issue[1]) };
  return { kind: "invalid" };
}

export const USAGE_FORMS = "Reply `narrowed`, `keep until YYYY-MM-DD` or `keep until #<issue>`.";
export const BUTTON_NARROWED = "I narrowed it";
export const BUTTON_KEEP30 = "Keep it for 30 days";

export function questionKeyboard(found: ScopeFound): Keyboard {
  const k = scopeKey(found);
  return { inline_keyboard: [[{ text: BUTTON_NARROWED, callback_data: `scope:narrowed:${k}` }, { text: BUTTON_KEEP30, callback_data: `scope:keep30:${k}` }]] };
}

export function questionText(repo: string, reason: string, ended: ScopeDecision | null, expected: string[] = [repo]): string {
  return [
    `contact-scope: the App installation reaches more than ${expected.join(" and ")}`,
    ...(ended ? [`The decision recorded ${ended.recorded_at.slice(0, 10)} kept this scope ${ended.until ? `until ${ended.until}` : `until issue #${ended.until_issue} closed`}; that term has ended.`] : []),
    reason,
    `To narrow it: ${scopeFix(expected)}`,
    "To keep this scope for now: press Keep it for 30 days, reply to this message with `keep until YYYY-MM-DD` or `keep until #<issue>`, or run `panelator-scheduler contacts scope keep --until <date>` (or `--until-issue <n>`) on the host.",
    "This is not asked again while the scope stays as it is and a recorded term holds; the scope check reports the scope as failed until it is narrowed.",
  ].join("\n");
}

export interface JudgeDeps {
  paths: StatePaths;
  repo: string;
  /** Spec 550 AC-5: the repositories the installation is expected to reach; `[repo]` when absent. */
  expected?: string[];
  /** The attached Telegram channel, or null. */
  telegram: TelegramChannel | null;
  telegramConfigured: boolean;
  notifier: Notifier;
  gh: TermGh;
  now: () => Date;
  log: Log;
}
export type Judgement =
  | { kind: "ok"; cleared: boolean }
  | { kind: "unchecked"; reason: string }
  | { kind: "kept" }
  | { kind: "pending" }
  | { kind: "asked"; why: "new" | "changed" | "term-ended" }
  | { kind: "send-failed"; error: string };

let chain: Promise<unknown> = Promise.resolve();
/** One judgement at a time within the process: two concurrent judgements must not both ask. */
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
};

/** Serialises a read-modify-write of the record with the judgements. */
export const withScopeRecord = serial;

/** Spec 281 AC-3: the one judgement of whether to ask. */
export function judgeScope(result: ScopeResult, d: JudgeDeps): Promise<Judgement> {
  return serial(() => judge(result, d));
}

async function judge(result: ScopeResult, d: JudgeDeps): Promise<Judgement> {
  const rec = await readScopeRecord(d.paths, d.log);
  if (result.status === "ok") {
    const had = rec.asked !== null || rec.decision !== null;
    if (had) {
      await writeScopeRecord(d.paths, { asked: null, decision: null });
      d.log({ kind: "contact-scope-ended", reason: "narrowed" });
    }
    return { kind: "ok", cleared: had };
  }
  if (!result.found) {
    await d.notifier.notify({ issue: 0, gate: "infra", label: "contact-scope-unchecked", text: `${result.reason}; the installation's scope was not verified on this run` }).catch(() => {});
    return { kind: "unchecked", reason: result.reason };
  }
  const found = result.found;
  let why: "new" | "changed" | "term-ended" = !rec.asked && !rec.decision ? "new" : "changed";
  let ended: ScopeDecision | null = null;
  if (rec.decision && sameScope(rec.decision.found, found)) {
    if (await termHolds(rec.decision, { now: d.now(), gh: d.gh, log: d.log })) return { kind: "kept" };
    why = "term-ended";
    ended = rec.decision;
  } else if (!rec.decision && rec.asked && sameScope(rec.asked.found, found)) return { kind: "pending" };
  const text = fitMessage(questionText(d.repo, result.reason, ended, d.expected ?? [d.repo]));
  let messageId: number | null = null;
  try {
    if (d.telegramConfigured) {
      if (!d.telegram) throw new Error("Telegram is configured but not attached");
      messageId = await d.telegram.sendReply(text, undefined, questionKeyboard(found));
      await record(d.paths, "maintainer.contact", d.now(), { channel: "telegram", kind: "notification", label: "contact-scope", text }).catch((e) => d.log({ kind: "error", error: `contact-scope record: ${(e as Error).message}` }));
    } else {
      const r = await d.notifier.notify({ issue: 0, gate: "infra", label: "contact-scope", text });
      if (r && r.channel === "suppressed") throw new Error("the notification was suppressed");
    }
  } catch (e) {
    d.log({ kind: "contact-scope-send-failed", error: (e as Error).message });
    return { kind: "send-failed", error: (e as Error).message };
  }
  await writeScopeRecord(d.paths, { asked: { found, at: d.now().toISOString(), message_id: messageId }, decision: null });
  d.log({ kind: "contact-scope-asked", why });
  return { kind: "asked", why };
}
