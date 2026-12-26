// The notices of a health event, in the form of the delivery notification path's `Notification` and `ClearSelector`
// (spec 472 AC-11, AC-12). A notice's label and text are built from one condition of the event and nothing else. The
// deduplication and the re-arming are the limiter's: this file keeps no state, has no notifier of its own and reads no clock.
import { CONDITION_AREA, HEALTH_CONDITIONS, type Condition, type ConditionCode, type HealthEvent } from "./health.ts";

export interface HealthNotice { issue: number; gate: string; label: string; text: string }
export interface HealthClear { issue: number; gate: string; label: string }
/** The scheduler's notifier, written out: `notify` and an optional `clear`, either of which may answer later. */
export interface HealthNotifier {
  notify(n: HealthNotice): unknown;
  clear?(sel: HealthClear): unknown;
}
export interface HealthSent { sent: number; suppressed: number; queued: number; failed: number; cleared: number }

const SENTENCES: Record<ConditionCode, string> = {
  "evidence-missing": "recovery evidence could not be read",
  "never-run": "no capture run is recorded",
  "heartbeat-missing": "no capture run was recorded when one was expected",
  "backup-stale": "datasets are past their recovery point target",
  "backup-never": "datasets have never been stored",
  "backup-failing": "the newest capture run failed",
  "backup-partial": "the newest capture run was interrupted",
  "restore-failed": "the newest restore drill failed",
  "restore-partial": "the newest restore drill verified only in part",
  "restore-stale": "the newest verified restore drill is older than its interval",
  "restore-never": "no restore drill counts as a verification",
  "capacity-deferred": "captures are deferred for lack of space",
  "capacity-cost": "the storage estimate does not fit the cap",
};
const GATE = "infra";

/** At most three entries: the largest two and the rest as `other`, or all of them when there are no more than three. */
function top3(entries: Array<[string, number]>): Array<[string, number]> {
  const sorted = [...entries].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (sorted.length <= 3) return sorted;
  const named = sorted.filter((e) => e[0] !== "other");
  const keep = named.slice(0, 2);
  const rest = sorted.filter((e) => !keep.includes(e)).reduce((a, e) => a + e[1], 0);
  return [...keep, ["other", rest]];
}
/** A number of the text: a very large one is written as a bound, so that the text stays short. */
const num = (n: number): string => (n > 999_999 ? "over 999999" : String(n));
const list = (entries: Array<[string, number]>): string => top3(entries).map(([k, n]) => `${k} ${num(n)}`).join(", ");

function textOf(c: Condition): string {
  const parts = [`Recovery health: ${SENTENCES[c.code]}.`, c.total > 0 ? `Count ${num(c.count)} of ${num(c.total)}.` : `Count ${num(c.count)}.`];
  if (c.age_s !== null) parts.push(`Age ${num(Math.floor(c.age_s / 3600))} hours.`);
  const prios = Object.entries(c.by_priority);
  if (prios.length > 0) parts.push(`Priorities: ${list(prios)}.`);
  if (c.reasons.length > 0) parts.push(`Reasons: ${list(c.reasons.map((r): [string, number] => [r.code, r.count]))}.`);
  parts.push("Checked on this host only.");
  return parts.join(" ");
}

const AREA_CODES = (area: string): ConditionCode[] => HEALTH_CONDITIONS.filter((c) => CONDITION_AREA[c] === area);

export function healthNotices(event: HealthEvent): { notify: HealthNotice[]; clear: HealthClear[] } {
  if (event.activation !== "enabled") return { notify: [], clear: [] };
  const listed = new Set(event.conditions.map((c) => c.code));
  const unknown = new Set<ConditionCode>();
  if (event.heartbeat.state === "unknown") AREA_CODES("heartbeat").forEach((c) => unknown.add(c));
  if (event.backup.state === "unknown") AREA_CODES("backup").forEach((c) => unknown.add(c));
  if (event.restore.state === "unknown") AREA_CODES("restore").forEach((c) => unknown.add(c));
  if (event.capacity.state === "unknown") AREA_CODES("capacity").forEach((c) => unknown.add(c));
  return {
    notify: event.conditions.map((c) => ({ issue: 0, gate: GATE, label: `recovery-${c.code}`, text: textOf(c) })),
    clear: HEALTH_CONDITIONS.filter((c) => !listed.has(c) && !unknown.has(c)).map((c) => ({ issue: 0, gate: GATE, label: `recovery-${c}` })),
  };
}

/** Clears first, then notices, in order. A call that throws is counted and its message is kept nowhere; the rest are still made. */
export async function sendHealth(notifier: HealthNotifier, event: HealthEvent): Promise<HealthSent> {
  const out: HealthSent = { sent: 0, suppressed: 0, queued: 0, failed: 0, cleared: 0 };
  const { notify, clear } = healthNotices(event);
  for (const sel of clear) {
    try {
      if (typeof notifier.clear === "function") { await notifier.clear(sel); out.cleared++; }
    } catch { out.failed++; }
  }
  for (const n of notify) {
    try {
      const r = await notifier.notify(n);
      const channel = typeof r === "object" && r !== null ? (r as { channel?: unknown }).channel : undefined;
      if (channel === "suppressed") out.suppressed++;
      else if (channel === "queued") out.queued++;
      else out.sent++;
    } catch { out.failed++; }
  }
  return out;
}
