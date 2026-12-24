// The reminder plan of spec 428: which hardware actions are outstanding, with
// counts, and the full text of the reminder, built from fixed words only. It
// reads a version 3 summary and a day it is handed; it reads no clock and
// copies no text of the register. A reminder is a message to the maintainer
// and nothing else: it approves nothing, orders nothing and contacts no one.
import type { HardwareEvidenceSummaryV3, UnavailableReason } from "./evidence-summary.ts";

export const PLAN_SCHEMA = "panelator-hardware-reminder-plan";
export const PLAN_VERSION = 1;
export const MAX_PLAN_BYTES = 16384;
export const MAX_REMINDER_TEXT = 4096;
export const LASTING_CATEGORIES = ["hold", "placement-review"] as const;
export const REMINDER_TEXT_PATTERN = /^[A-Za-z0-9 .,:()'_\n-]*$/;
export const ACTIONS_LEAD = "Hardware actions outstanding. This is a reminder only: it approves nothing, orders nothing and contacts no one.";
export const UNOWNED_HOLD_LINE = "- the current attempt is on hold and no open action is recorded for it";
export const ACTIONS_CLOSE = "To end a reminder, set the action's state to resolved in the private register. To postpone it, write a later due_on.";
export const ON_LEAD = "Hardware reminders are on.";
export const ON_CLOSE = "Retire a timer of your own only for an action counted here as reminded or scheduled.";

export interface ReminderPlan {
  schema: typeof PLAN_SCHEMA;
  version: 1;
  day: string;
  status: "ok" | "unavailable";
  reason: null | UnavailableReason;
  marks: { key: string; count: number }[];
  counts: { open: number; reminded: number; manual: number; scheduled: number; undated: number };
  actions_text: string | null;
  on_text: string | null;
}

const OWNER_WORDS = {
  maintainer: "yours",
  manufacturer: "waiting on the manufacturer (yours to check)",
  shipper: "waiting on the shipper (yours to check)",
  unknown: "owner not recorded",
} as const;

type Entry = Extract<HardwareEvidenceSummaryV3["actions"], { status: "available" }>["entries"][number];

function dueWords(e: Entry): string {
  switch (e.due) {
    case "today": return "due today";
    case "overdue":
      if (e.overdue_days === null) return "overdue";
      if (e.overdue_days === 1) return "overdue by 1 day";
      return e.overdue_days >= 99 ? "overdue by 99 days or more" : `overdue by ${e.overdue_days} days`;
    case "unreadable": return "due day not readable";
    default: return "no due day";
  }
}
const attemptWords = (e: Entry): string =>
  e.attempt === "earlier" ? ", for an earlier attempt" : e.attempt === "unknown" ? ", for an attempt the register does not name" : "";

export function planReminders(summary: HardwareEvidenceSummaryV3, day: string): ReminderPlan {
  const base = { schema: PLAN_SCHEMA, version: PLAN_VERSION, day } as const;
  const a = summary.actions;
  if (a.status !== "available") {
    return {
      ...base, status: "unavailable", reason: a.reason, marks: [],
      counts: { open: 0, reminded: 0, manual: 0, scheduled: 0, undated: 0 }, actions_text: null, on_text: null,
    };
  }
  const open = a.entries.filter((e) => e.state === "open");
  const reminded: Entry[] = [];
  let manual = 0;
  let scheduled = 0;
  let undated = 0;
  for (const e of open) {
    if (e.reminder === "manual") manual++;
    else if (e.due === "today" || e.due === "overdue" || e.due === "unreadable" ||
      (e.due === "none" && (LASTING_CATEGORIES as readonly string[]).includes(e.category))) reminded.push(e);
    else if (e.due === "scheduled") scheduled++;
    else undated++;
  }
  const groups = new Map<string, number>();
  for (const e of reminded) {
    const k = `${e.category}/${e.owner}/${e.attempt}`;
    groups.set(k, (groups.get(k) ?? 0) + 1);
  }
  const ord = summary.order;
  const unowned = ord.status === "available" && ord.current !== null && ord.current.disposition === "on-hold" &&
    !a.truncated && !open.some((e) => e.attempt === "current");
  if (unowned) groups.set("unowned-hold", 1);
  const marks = [...groups.entries()].map(([key, count]) => ({ key, count })).sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));

  const truncatedLine = "More actions are open than this message lists.";
  let actionsText: string | null = null;
  if (marks.length > 0) {
    const lines = [ACTIONS_LEAD];
    for (const e of reminded) lines.push(`- ${e.category}, ${OWNER_WORDS[e.owner]}, ${dueWords(e)}${attemptWords(e)}`);
    if (unowned) lines.push(UNOWNED_HOLD_LINE);
    if (a.truncated) lines.push(truncatedLine);
    if (manual > 0) lines.push(`${manual} more left to your own timers (reminder: manual).`);
    if (ord.status === "available" && ord.current !== null && ord.current.freshness === "stale" && ord.current.age_days !== null) {
      lines.push(`The register's last observation of the current attempt is ${ord.current.age_days} days old.`);
    }
    lines.push(ACTIONS_CLOSE);
    actionsText = lines.join("\n");
  }
  const counts = { open: open.length, reminded: reminded.length, manual, scheduled, undated };
  const on = [
    ON_LEAD,
    `Open actions: ${counts.open}. Reminded now: ${counts.reminded}. Scheduled for a later day: ${scheduled}. Left to your own timers: ${manual}. Without a due day and never reminded: ${undated}.`,
  ];
  if (a.truncated) on.push(truncatedLine);
  on.push(ON_CLOSE);
  return { ...base, status: "ok", reason: null, marks, counts, actions_text: actionsText, on_text: on.join("\n") };
}
