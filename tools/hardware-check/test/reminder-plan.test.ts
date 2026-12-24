import { afterEach, describe, expect, it } from "vitest";
import { readSummaryV3, summarizeV3, type HardwareEvidenceSummaryV3 } from "../src/evidence-summary.ts";
import { projectRegisterV3 } from "../src/order-register.ts";
import {
  ACTIONS_CLOSE, ACTIONS_LEAD, MAX_PLAN_BYTES, MAX_REMINDER_TEXT, ON_CLOSE, ON_LEAD, planReminders, REMINDER_TEXT_PATTERN, UNOWNED_HOLD_LINE,
} from "../src/reminder-plan.ts";
import { NOW } from "./fixtures/records.ts";
import { loadRegister, MAX_REGISTER_BYTES } from "../src/order-register.ts";
import { canaryNamedDir, recordFor, removeMade, safeCanary, REGISTER_CANARIES as CAN, writeRegisterDir } from "./fixtures/registers.ts";
import { canaryRegister, replacedRegister, withActions } from "./fixtures/reminders.ts";

afterEach(removeMade);

const DAY = "2026-12-24";
const RULE = { zone: "UTC", hour: 9 };
const base = (): any => JSON.parse(JSON.stringify(summarizeV3({ now: NOW, record: recordFor(), register: projectRegisterV3({ ok: true, value: withActions([]) }, recordFor(), NOW, RULE) })));
type E = { category?: string; owner?: string; state?: string; due?: string; overdue_days?: number | null; attempt?: string; reminder?: string };
const entry = (e: E = {}) => ({ category: "follow-up", owner: "maintainer", state: "open", due: "today", overdue_days: null, attempt: "none", reminder: "automatic", ...e });
function mk(entries: E[], over: { truncated?: boolean; disposition?: string; stale?: number } = {}): HardwareEvidenceSummaryV3 {
  const s = base();
  s.actions = { status: "available", entries: entries.map(entry), truncated: over.truncated ?? false };
  if (over.disposition) s.order.current = { ...s.order.current, disposition: over.disposition };
  if (over.stale !== undefined) s.order.current = { ...s.order.current, freshness: "stale", age_days: over.stale };
  expect(readSummaryV3(s).ok).toBe(true);
  return s;
}
const ofRegister = (r: unknown): HardwareEvidenceSummaryV3 =>
  summarizeV3({ now: NOW, record: recordFor(), register: projectRegisterV3({ ok: true, value: r }, recordFor(), NOW, RULE) });
const keys = (e: E[], o = {}) => planReminders(mk(e, o), DAY).marks.map((m) => `${m.key}=${m.count}`);

describe("AC-6 the plan", () => {
  it("is unavailable with the section's reason", () => {
    const s: any = base();
    s.actions = { status: "unavailable", reason: "source-missing" };
    expect(planReminders(s, DAY)).toEqual({
      schema: "panelator-hardware-reminder-plan", version: 1, day: DAY, status: "unavailable", reason: "source-missing", marks: [],
      counts: { open: 0, reminded: 0, manual: 0, scheduled: 0, undated: 0 }, actions_text: null, on_text: null,
    });
  });
  it("classifies open entries into four classes, both sides of each rule", () => {
    const p = planReminders(mk([
      entry({ due: "today" }), { due: "overdue", overdue_days: 2 }, { due: "unreadable" }, { due: "none", category: "hold" }, { due: "none", category: "placement-review" },
      { due: "scheduled" }, { due: "scheduled", category: "hold" }, { due: "none" }, { due: "none", category: "other" },
      { due: "today", reminder: "manual" }, { due: "none", category: "hold", reminder: "manual" },
      { due: "today", state: "resolved" },
    ]), DAY);
    expect(p.counts).toEqual({ open: 11, reminded: 5, manual: 2, scheduled: 2, undated: 2 });
    expect(p.status).toBe("ok");
    expect(p.reason).toBeNull();
    expect(p.day).toBe(DAY);
  });
  it("groups marks by category, owner and attempt, sorted by key", () => {
    expect(keys([{ category: "hold" }, { category: "follow-up", owner: "shipper" }, { category: "follow-up", owner: "shipper" }, { category: "follow-up", attempt: "earlier" }])).toEqual([
      "follow-up/maintainer/earlier=1", "follow-up/shipper/none=2", "hold/maintainer/none=1",
    ]);
  });
  it("marks an unowned hold only when no open action names the current attempt", () => {
    expect(keys([], { disposition: "on-hold" })).toEqual(["unowned-hold=1"]);
    expect(keys([{ attempt: "current", due: "scheduled" }], { disposition: "on-hold" })).toEqual([]);
    expect(keys([{ attempt: "current", state: "resolved" }], { disposition: "on-hold" })).toEqual(["unowned-hold=1"]);
    expect(keys([{ attempt: "earlier" }], { disposition: "on-hold" })).toEqual(["follow-up/maintainer/earlier=1", "unowned-hold=1"]);
    expect(keys([], { disposition: "on-hold", truncated: true })).toEqual([]);
    expect(keys([], { disposition: "submitted" })).toEqual([]);
    const s: any = mk([], { disposition: "on-hold" });
    s.order = { status: "unavailable", reason: "source-missing" };
    expect(planReminders(s, DAY).marks).toEqual([]);
  });
  it("does not remind a scheduled hold", () => {
    expect(keys([{ category: "hold", due: "scheduled" }])).toEqual([]);
    expect(keys([{ category: "hold", due: "none" }])).toEqual(["hold/maintainer/none=1"]);
  });
});

describe("AC-7 the texts", () => {
  it("writes one entry of each owner and due state", () => {
    const p = planReminders(mk([
      { due: "overdue", overdue_days: 99, owner: "manufacturer", category: "engineering-report-review", attempt: "unknown" },
      { due: "overdue", overdue_days: 3, owner: "shipper", category: "receipt-check" },
      { due: "overdue", overdue_days: 1 }, { due: "overdue", overdue_days: null }, { due: "today", owner: "unknown", attempt: "earlier" },
      { due: "unreadable" }, { due: "none", category: "hold", attempt: "current" }, { due: "today", reminder: "manual" },
    ], { stale: 20 }), DAY);
    expect(p.actions_text).toBe([
      ACTIONS_LEAD,
      "- engineering-report-review, waiting on the manufacturer (yours to check), overdue by 99 days or more, for an attempt the register does not name",
      "- receipt-check, waiting on the shipper (yours to check), overdue by 3 days",
      "- follow-up, yours, overdue by 1 day",
      "- follow-up, yours, overdue",
      "- follow-up, owner not recorded, due today, for an earlier attempt",
      "- follow-up, yours, due day not readable",
      "- hold, yours, no due day",
      "1 more left to your own timers (reminder: manual).",
      "The register's last observation of the current attempt is 20 days old.",
      ACTIONS_CLOSE,
    ].join("\n"));
    expect(p.on_text).toBe([
      ON_LEAD,
      "Open actions: 8. Reminded now: 7. Scheduled for a later day: 0. Left to your own timers: 1. Without a due day and never reminded: 0.",
      ON_CLOSE,
    ].join("\n"));
    expect(ACTIONS_LEAD).toContain("reminder only");
  });
  it("writes the unowned hold and the truncation lines", () => {
    const p = planReminders(mk([{ due: "today" }], { truncated: true, disposition: "on-hold" }), DAY);
    expect(p.actions_text!.split("\n").slice(1, 3)).toEqual(["- follow-up, yours, due today", "More actions are open than this message lists."]);
    const q = planReminders(mk([], { disposition: "on-hold" }), DAY);
    expect(q.actions_text).toBe([ACTIONS_LEAD, UNOWNED_HOLD_LINE, ACTIONS_CLOSE].join("\n"));
    expect(planReminders(mk([{ due: "none" }]), DAY).actions_text).toBeNull();
    expect(planReminders(mk([{ due: "none" }]), DAY).on_text).toContain("Without a due day and never reminded: 1.");
    expect(planReminders(mk([{ due: "none" }], { truncated: true }), DAY).on_text).toContain("More actions are open than this message lists.");
  });
  it("writes the plan of a replaced attempt (AC-5)", () => {
    const old = [
      { category: "placement-review", owner: "maintainer", state: "open", due_on: "2026-12-20", attempt: "a" },
      { category: "hold", owner: "maintainer", state: "resolved", attempt: "a" },
    ];
    const p = planReminders(ofRegister(replacedRegister(old)), DAY);
    expect(p.marks).toEqual([{ key: "placement-review/maintainer/earlier", count: 1 }]);
    expect(p.actions_text).toBe([ACTIONS_LEAD, "- placement-review, yours, overdue by 4 days, for an earlier attempt", ACTIONS_CLOSE].join("\n"));
    expect(p.actions_text).not.toMatch(/reviewed|held|resolved by/);
    const q = planReminders(ofRegister(replacedRegister([...old, { ...old[0], attempt: "b" }])), DAY);
    expect(q.marks).toEqual([{ key: "placement-review/maintainer/current", count: 1 }, { key: "placement-review/maintainer/earlier", count: 1 }]);
  });
  it("keeps the longest plan within the bounds", () => {
    const longest: E = { category: "engineering-report-review", owner: "manufacturer", due: "overdue", overdue_days: 99, attempt: "unknown" };
    const p = planReminders(mk(Array.from({ length: 16 }, () => longest), { truncated: true, stale: 99, disposition: "on-hold" }), DAY);
    expect(p.actions_text!.split("\n")[1]!.length).toBe(144);
    for (const t of [p.actions_text!, p.on_text!]) {
      expect(t.length).toBeLessThanOrEqual(MAX_REMINDER_TEXT);
      expect(t).toMatch(REMINDER_TEXT_PATTERN);
    }
    expect(p.actions_text!.length).toBeLessThan(3000);
    expect(Buffer.byteLength(JSON.stringify(p))).toBeLessThanOrEqual(MAX_PLAN_BYTES);
  });
});

describe("AC-8 the plan holds nothing of the register", () => {
  it("serialises no canary, no other date and no key", () => {
    const loaded = [{ ok: true, value: canaryRegister() }, loadRegister(writeRegisterDir("a: [unclosed")), loadRegister(`${writeRegisterDir({})}/nope`),
      loadRegister(canaryNamedDir(canaryRegister())), loadRegister(canaryNamedDir("unreadable")), loadRegister(canaryNamedDir("missing")),
      loadRegister(canaryNamedDir({ schema: "other", version: 1 })), loadRegister(canaryNamedDir({ schema: "panelator-hardware-register", version: 2 })),
      loadRegister(canaryNamedDir("a: [unclosed"))] as const;
    for (const reg of loaded) {
      const s = summarizeV3({ now: NOW, record: recordFor(), register: projectRegisterV3(reg, recordFor(), NOW, RULE) });
      const text = JSON.stringify(planReminders(s, DAY));
      for (const c of CAN) {
        expect(text).not.toContain(c);
        expect(text).not.toContain(safeCanary(c));
      }
      expect(text).not.toContain("panelator-test-hwcheck");
      expect(text.match(/\d{4}-\d{2}-\d{2}/g) ?? []).toEqual(text.includes(DAY) ? [DAY] : []);
      expect(text).not.toMatch(/resolution|"next"|extra\d|"id"/);
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_PLAN_BYTES);
    }
  });
  it("stays within the plan bound for a register of the maximum size", () => {
    const r = withActions([]);
    const one = { category: "follow-up", owner: "maintainer", state: "open", due_on: "2026-12-01", attempt: "try-1", next: "x".repeat(200) };
    for (let i = 0; i < Math.floor(MAX_REGISTER_BYTES / 400); i++) r.actions.push({ ...one });
    const s = summarizeV3({ now: NOW, record: recordFor(), register: projectRegisterV3({ ok: true, value: r }, recordFor(), NOW, RULE) });
    expect(Buffer.byteLength(JSON.stringify(planReminders(s, DAY)))).toBeLessThanOrEqual(MAX_PLAN_BYTES);
  });
});
