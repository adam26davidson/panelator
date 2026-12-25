// Spec 457 AC-11 to AC-13: the reconciliation of a held state directory against a document of current external truth the
// caller supplies. It compares and reports. It releases nothing, executes nothing, sends nothing and calls no service; the
// report holds no command, no action object and no text to send.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readParties } from "../contacts/gate.ts";
import { readScopeRecord } from "../contacts/scope-decision.ts";
import { readChanges } from "../console/state.ts";
import { openIndex } from "../events/index.ts";
import { readOutbox } from "../notify/telegram.ts";
import { listBlocked } from "../state/blocked.ts";
import { listClaims } from "../state/claims.ts";
import { listPaused } from "../state/paused.ts";
import { statePaths, type StatePaths } from "../state/paths.ts";
import { CHECKPOINT_POSITIONS } from "./checkpoint.ts";
import { isHeld, readHold } from "./hold.ts";

export interface IssueTruth { number: number; open: boolean; in_progress: boolean; needs_decision: boolean; pr: { number: number; head_sha: string; state: "open" | "merged" | "closed" } | null }
/** A `null` part is unknown truth (an outage), never an empty one. */
export interface Truth {
  observed_at: string;
  issues: IssueTruth[] | null;
  sent: string[] | null;
  approvals: { parties: string[] } | null;
  deployment: { console_tree: string } | null;
}

export interface Item { kind: string; key: string | number; finding: string; held: boolean; actions?: string[]; count?: number }
export interface Report {
  format: "panelator-recovery-reconciliation";
  version: 1;
  checkpoint: { generation: string | null; at: string | null } | null;
  observed_at: string;
  items: Item[];
  counts: Record<string, number>;
  release: "held";
}

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const codeOf = (e: unknown): string => (typeof e === "object" && e !== null && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : "");
const rel = (paths: StatePaths, p: string): string => p.slice(paths.root.length).replace(/^\/+/, "");

function requireHeld(root: string): StatePaths {
  const paths = statePaths(root);
  if (!isHeld(paths)) throw new Error("not-held");
  return paths;
}

/** The committed size of a file: the bytes up to and including its last newline. Null when the file is absent. */
function committedSize(path: string): number | null {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) { if (codeOf(e) === "ENOENT") return null; throw e; }
  try {
    const size = fstatSync(fd).size;
    const buf = Buffer.alloc(65536);
    for (let end = size; end > 0;) {
      const start = Math.max(0, end - buf.length);
      const n = readSync(fd, buf, 0, end - start, start);
      const i = buf.subarray(0, n).lastIndexOf(10);
      if (i >= 0) return start + i + 1;
      end = start;
    }
    return 0;
  } finally { closeSync(fd); }
}

const readJson = (path: string): { found: false } | { found: true; value: unknown } => {
  try { return { found: true, value: JSON.parse(readFileSync(path, "utf8")) }; } catch (e) { if (codeOf(e) === "ENOENT") return { found: false }; throw e; }
};
const lines = (path: string): number | null => { try { return readFileSync(path, "utf8").split("\n").filter((l) => l !== "").length; } catch (e) { if (codeOf(e) === "ENOENT") return null; throw e; } };
const countFiles = (dir: string): number | null => {
  try {
    let n = 0;
    for (const e of readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? (countFiles(join(dir, e.name)) ?? 0) : 1;
    return n;
  } catch (e) { if (codeOf(e) === "ENOENT") return null; throw e; }
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function reconcile(root: string, truth: Truth): Promise<Report> {
  const paths = requireHeld(root);
  const items: Item[] = [];
  const add = (kind: string, key: string | number, finding: string, held = true, extra: Partial<Item> = {}): void => { items.push({ kind, key, finding, held, ...extra }); };
  const unreadable = (key: string): void => add("state", key, "unreadable");
  /** Runs one store's reader; an absent store holds no records, a refusal is one `state` item and the others go on. */
  const store = async <T>(key: string, read: () => Promise<T[]> | T[]): Promise<{ ok: boolean; rows: T[] }> => {
    try { return { ok: true, rows: await read() }; } catch (e) { if (codeOf(e) === "ENOENT") return { ok: true, rows: [] }; unreadable(key); return { ok: false, rows: [] }; }
  };

  const hold = readHold(paths);
  if (hold === null) unreadable("recovery-hold.json");

  // Claims, paused and blocked records against the truth about issues.
  const claims = await store("claims", () => listClaims(paths));
  const paused = await store("paused", () => listPaused(paths));
  const blocked = await store("blocked", () => listBlocked(paths));
  const judge = (kind: "claim" | "paused" | "blocked", issue: number, pr: { number: number; head_sha: string } | null): void => {
    const t = truth.issues === null ? undefined : truth.issues.find((x) => x.number === issue);
    if (t === undefined) return add(kind, issue, "unknown");
    const here = kind === "paused" ? t.open && !t.in_progress && t.needs_decision : t.open && t.in_progress;
    const prOk = pr === null || (t.pr !== null && t.pr.state === "open" && t.pr.number === pr.number && t.pr.head_sha === pr.head_sha);
    if (here && prOk) add(kind, issue, "matches", false); else add(kind, issue, "divergent");
  };
  for (const c of claims.rows) judge("claim", c.issue, c.state.pr ?? null);
  for (const r of paused.rows) judge("paused", r.issue, r.state.pr ?? null);
  for (const r of blocked.rows) judge("blocked", r.issue, r.pr ?? r.state.pr ?? null);
  if (truth.issues !== null && claims.ok && paused.ok && blocked.ok) {
    const tracked = new Set([...claims.rows, ...paused.rows, ...blocked.rows].map((r) => r.issue));
    for (const t of truth.issues) if (t.open && t.in_progress && !tracked.has(t.number)) add("claim", t.number, "untracked");
  }

  // What the scheduler was doing at the checkpoint: reported per claim with the action types only.
  for (const c of claims.rows) {
    const types: string[] = (c.pendingActions ?? []).map((a) => a.type);
    if (c.pendingEvent) types.push(`pending_event:${c.pendingEvent.type}`);
    if (c.stageRun) types.push("stage_run");
    if (c.run_id) types.push("run");
    if (types.length > 0) add("action", c.issue, "uncertain", true, { actions: types });
  }

  // The logs against the positions of the checkpoint's generation.
  if (hold !== null && hold.generation !== null) {
    const recorded = new Map(hold.positions.map((p) => [p.path, p.bytes]));
    const names = new Set<string>(recorded.keys());
    for (const p of CHECKPOINT_POSITIONS) {
      if (p === "events") { try { for (const f of readdirSync(paths.events)) if (/^\d{4}-\d{2}\.jsonl$/.test(f)) names.add(`events/${f}`); } catch (e) { if (codeOf(e) !== "ENOENT") unreadable("events"); } } else names.add(p);
    }
    for (const name of [...names].sort()) {
      let size: number | null;
      try { size = committedSize(join(paths.root, name)); } catch { unreadable(name); continue; }
      const at = recorded.get(name);
      if (size === null && at === undefined) continue;
      if (size === null || (at !== undefined && size < at)) add("log", name, "behind-checkpoint");
      else if (size > (at ?? 0)) add("log", name, "ahead-of-checkpoint");
      else add("log", name, "at-checkpoint", false);
    }
  }

  // The outbox against the record of sent notifications and the truth about delivery.
  const sentRecord = new Set<string>();
  try {
    const j = readJson(paths.notifySent);
    if (j.found) { if (!isObj(j.value)) throw new Error("not an object"); for (const k of Object.keys(j.value)) sentRecord.add(k); }
  } catch { unreadable(rel(paths, paths.notifySent)); }
  const outbox = await readOutbox(paths.telegramOutbox);
  const seen = new Map<string, number>();
  for (const e of outbox) seen.set(e.identity, (seen.get(e.identity) ?? 0) + 1);
  const truthSent = new Set(truth.sent ?? []);
  for (const e of outbox) {
    const dup = (seen.get(e.identity) ?? 0) > 1 || sentRecord.has(e.identity) || truthSent.has(e.identity);
    add("outbox", sha(e.identity), dup ? "duplicate" : "unsent");
  }

  // Questions still waiting.
  for (const r of paused.rows) if (r.telegram?.sent === true && r.answer === null) add("question", r.issue, "pending");
  try {
    const j = readJson(paths.telegramPending);
    if (j.found) { if (!isObj(j.value)) throw new Error("not an object"); if (j.value.selection !== null && j.value.selection !== undefined) add("question", rel(paths, paths.telegramPending), "pending"); }
  } catch { unreadable(rel(paths, paths.telegramPending)); }

  // Approvals are the maintainer's; a restored one is trusted only when the truth holds it now.
  const parties = await store("contacts/parties.json", () => readParties(paths));
  const approved = truth.approvals === null ? null : new Set(truth.approvals.parties);
  for (const p of parties.rows) add("approval", sha(p.party), approved !== null && approved.has(p.party) ? "confirmed" : "stale", !(approved !== null && approved.has(p.party)));
  let scopeBad = false;
  const scope = await readScopeRecord(paths, () => { scopeBad = true; });
  if (scopeBad) unreadable(rel(paths, paths.contactsScope));
  else if (scope.decision !== null) add("approval", rel(paths, paths.contactsScope), "stale");
  const pendingChanges = (await readChanges(paths)).filter((c) => c.status === "pending").length;
  if (pendingChanges > 0) add("approval", rel(paths, paths.consoleChanges), "stale", true, { count: pendingChanges });

  // Decisions and patches restored.
  for (const [kind, path, count] of [
    ["decision", paths.questionsLog, () => lines(paths.questionsLog)], ["decision", paths.escalations, () => countFiles(paths.escalations)],
    ["decision", paths.parametersHistory, () => lines(paths.parametersHistory)], ["patch", paths.patches, () => countFiles(paths.patches)],
  ] as const) {
    try { const n = count(); if (n !== null) add(kind, rel(paths, path), "restored", false, { count: n }); } catch { unreadable(rel(paths, path)); }
  }

  // Deployment records against the console live now.
  let deploy: { tree: string } | null = null;
  let auto: { running: boolean } | null = null;
  try { const j = readJson(paths.consoleDeploy); if (j.found) { if (!isObj(j.value) || typeof j.value.console_tree !== "string") throw new Error("bad"); deploy = { tree: j.value.console_tree }; } } catch { unreadable(rel(paths, paths.consoleDeploy)); }
  try { const j = readJson(paths.consoleAutoDeploy); if (j.found) { if (!isObj(j.value) || typeof j.value.outcome !== "string") throw new Error("bad"); auto = { running: j.value.outcome === "running" }; } } catch { unreadable(rel(paths, paths.consoleAutoDeploy)); }
  if (deploy !== null || auto !== null) {
    const key = rel(paths, deploy !== null ? paths.consoleDeploy : paths.consoleAutoDeploy);
    if (truth.deployment === null) add("deployment", key, "unknown");
    else if (auto?.running === true || (deploy !== null && deploy.tree !== truth.deployment.console_tree)) add("deployment", key, "divergent");
    else if (deploy === null) add("deployment", key, "unknown");
    else add("deployment", key, "matches", false);
  }

  const counts: Record<string, number> = {};
  for (const i of items) counts[i.finding] = (counts[i.finding] ?? 0) + 1;
  return {
    format: "panelator-recovery-reconciliation", version: 1,
    checkpoint: hold === null ? null : { generation: hold.generation, at: hold.checkpoint_at },
    observed_at: truth.observed_at, items, counts, release: "held",
  };
}

/** AC-13: builds the event index of a held root from its restored event files. */
export function rebuildRestoredIndex(root: string): { files: number; events: number; skipped: number } {
  const paths = requireHeld(root);
  let skipped = 0;
  const db = openIndex(paths, { log: (rec) => { if (rec.kind === "events-index-skipped-lines") skipped += Number(rec.count) || 0; } });
  try {
    const events = Number((db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number | bigint }).n);
    const files = readdirSync(paths.events).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).length;
    return { files, events, skipped };
  } finally { db.close(); }
}
