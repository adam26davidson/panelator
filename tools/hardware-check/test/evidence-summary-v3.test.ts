import { stringify } from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_SUMMARY_BYTES, readSummary, readSummaryV2, readSummaryV3, summarizeV2, summarizeV3, type RegisterInput,
} from "../src/evidence-summary.ts";
import { loadRegister, MAX_REGISTER_BYTES, projectRegister, projectRegisterV3, reminderDay, type DueRule } from "../src/order-register.ts";
import { NOW } from "./fixtures/records.ts";
import { canaryNamedDir, emptyDir, recordFor, removeMade, safeCanary, REGISTER_CANARIES as CAN, writeRegisterDir } from "./fixtures/registers.ts";
import { canaryRegister, replacedRegister, withActions } from "./fixtures/reminders.ts";

afterEach(() => {
  removeMade();
  vi.useRealTimers();
});

const RULE: DueRule = { zone: "UTC", hour: 9 };
const at = (s: string) => new Date(s);
const berlin: DueRule = { zone: "Europe/Berlin", hour: 9 };
const proj = (r: unknown, rule = RULE, now = NOW): any => {
  const p = projectRegisterV3({ ok: true, value: r }, recordFor(), now, rule);
  if (!p.ok) throw new Error(p.reason);
  return p.value;
};
const acts = (r: unknown, rule = RULE, now = NOW): any[] => proj(r, rule, now).actions;
const sum = (r: unknown, rule = RULE, now = NOW) =>
  summarizeV3({ now, record: recordFor(), register: projectRegisterV3({ ok: true, value: r }, recordFor(), now, rule) });
const act = (over: Record<string, unknown> = {}) => ({ category: "follow-up", owner: "maintainer", state: "open", ...over });

describe("AC-1 the reminder day", () => {
  it("begins at the hour in the zone, in winter and summer", () => {
    expect(reminderDay(at("2026-12-10T07:59:00Z"), berlin)).toBe("2026-12-09");
    expect(reminderDay(at("2026-12-10T08:00:00Z"), berlin)).toBe("2026-12-10");
    expect(reminderDay(at("2026-07-10T06:59:00Z"), berlin)).toBe("2026-07-09");
    expect(reminderDay(at("2026-07-10T07:00:00Z"), berlin)).toBe("2026-07-10");
  });
  it("gives one reminder day per day across a clock change, none twice", () => {
    const hours = (from: string, n: number) => Array.from({ length: n }, (_, i) => reminderDay(new Date(Date.parse(from) + i * 3_600_000), berlin));
    for (const from of ["2026-03-28T00:00:00Z", "2026-10-24T00:00:00Z"]) {
      const days = hours(from, 72);
      expect(days).toEqual([...days].sort());
      const runs = days.reduce<number[]>((acc, d, i) => (i > 0 && days[i - 1] === d ? (acc[acc.length - 1]!++, acc) : [...acc, 1]), []);
      for (const n of runs.slice(1, -1)) expect([23, 24, 25]).toContain(n);
    }
  });
  it("differs by zone and does not read the clock", () => {
    const t = at("2026-12-10T09:30:00Z");
    expect(reminderDay(t, { zone: "UTC", hour: 9 })).toBe("2026-12-10");
    expect(reminderDay(t, { zone: "Pacific/Auckland", hour: 9 })).toBe("2026-12-10".replace("10", "10"));
    expect(reminderDay(at("2026-12-10T00:00:00Z"), { zone: "Pacific/Auckland", hour: 9 })).toBe("2026-12-10");
    expect(reminderDay(at("2026-12-10T00:00:00Z"), { zone: "UTC", hour: 9 })).toBe("2026-12-09");
    vi.useFakeTimers();
    vi.setSystemTime(at("2000-01-01T00:00:00Z"));
    const a = reminderDay(t, berlin);
    vi.setSystemTime(at("2040-06-01T00:00:00Z"));
    expect(reminderDay(t, berlin)).toBe(a);
  });
  it("throws a RangeError for an invalid now, zone or hour", () => {
    expect(() => reminderDay(new Date(NaN), RULE)).toThrow(RangeError);
    expect(() => reminderDay(NOW, { zone: "Nowhere/Fictional", hour: 9 })).toThrow(RangeError);
    expect(() => reminderDay(NOW, { zone: "UTC", hour: 24 })).toThrow(RangeError);
    expect(() => reminderDay(NOW, { zone: "UTC", hour: 1.5 })).toThrow(RangeError);
    expect(() => reminderDay(NOW, { zone: "UTC", hour: -1 })).toThrow(RangeError);
  });
});

describe("AC-2 what is read of an action", () => {
  // NOW is 2026-12-24T12:00Z, hour 9 UTC: the reminder day is 2026-12-24.
  it("reads due_on against the reminder day", () => {
    const r = acts(withActions([
      act({ due_on: "2026-12-25" }), act({ due_on: "2026-12-24" }), act({ due_on: "2026-12-23" }), act({}), act({ due_on: null }),
      act({ due_on: "2026-12-24T00:00:00Z" }), act({ due_on: 5 }), act({ due_on: "2026-02-30" }), act({ due_on: "soon" }),
    ]));
    const by = (d: string) => r.filter((x) => x.due === d).length;
    expect(by("scheduled")).toBe(1);
    expect(by("today")).toBe(1);
    expect(by("overdue")).toBe(1);
    expect(by("none")).toBe(2);
    expect(by("unreadable")).toBe(4);
    expect(r.find((x) => x.due === "overdue").overdue_days).toBe(1);
    const p = proj(withActions([act({ due_on: "soon" }), act({ due_on: 7 })]));
    expect(p.order.issues.find((i: any) => i.code === "time-malformed").count).toBe(2);
  });
  it("uses the reminder day, not the UTC day, and caps the days at 99", () => {
    const early = at("2026-12-24T07:59:00Z");
    expect(acts(withActions([act({ due_on: "2026-12-24" })]), berlin, early)[0].due).toBe("scheduled");
    expect(acts(withActions([act({ due_on: "2026-12-23" })]), berlin, early)[0].due).toBe("today");
    expect(acts(withActions([act({ due_on: "2026-12-23" })]), berlin, at("2026-12-24T08:00:00Z"))[0].due).toBe("overdue");
    expect(acts(withActions([act({ due_on: "2025-01-01" })]))[0].overdue_days).toBe(99);
  });
  it("gives a resolved action no due state", () => {
    const [a] = acts(withActions([act({ state: "resolved", due_on: "2020-01-01" })]));
    expect(a).toMatchObject({ due: "none", overdue_days: null });
    expect(proj(withActions([act({ state: "resolved", due_on: "junk" })])).order.issues).toEqual([]);
  });
  it("reads the attempt relation", () => {
    const r = replacedRegister([act({ attempt: "a" }), act({ attempt: "b" }), act(), act({ attempt: "zzz" }), act({ attempt: 4 })]);
    expect(acts(r).map((x) => x.attempt).sort()).toEqual(["current", "earlier", "none", "unknown", "unknown"]);
    expect(proj(r).order.issues.find((i: any) => i.code === "unrecognized-value").count).toBe(2);
  });
  it("reads the reminder mode and never silences on an unreadable one", () => {
    const r = acts(withActions([act({ reminder: "manual" }), act({ reminder: "automatic" }), act(), act({ reminder: "off" })]));
    expect(r.map((x) => x.reminder).sort()).toEqual(["automatic", "automatic", "automatic", "manual"]);
    expect(proj(withActions([act({ reminder: "off" })])).order.issues).toEqual([{ code: "unrecognized-value", count: 1 }]);
  });
  it("orders unresolved by due state, more overdue first, then resolved", () => {
    const r = withActions([
      act({ state: "resolved" }), act({ due_on: "2026-12-30" }), act(), act({ due_on: "2026-12-24" }), act({ due_on: "2026-12-20" }),
      act({ due_on: "2026-12-10" }), act({ due_on: "bad" }),
    ]);
    expect(acts(r).map((x) => `${x.state}/${x.due}/${x.overdue_days}`)).toEqual([
      "open/unreadable/null", "open/overdue/14", "open/overdue/4", "open/today/null", "open/none/null", "open/scheduled/null", "resolved/none/null",
    ]);
  });
  it("lets the limit of 16 drop resolved and scheduled before due actions", () => {
    const list = [...Array.from({ length: 10 }, () => act({ state: "resolved" })), ...Array.from({ length: 10 }, () => act({ due_on: "2026-12-30" })), ...Array.from({ length: 10 }, () => act({ due_on: "2026-12-01" }))];
    const s: any = sum(withActions(list));
    expect(s.actions.truncated).toBe(true);
    expect(s.actions.entries.filter((e: any) => e.due === "overdue")).toHaveLength(10);
    expect(s.actions.entries.filter((e: any) => e.state === "resolved")).toHaveLength(0);
  });
  it("keeps projectRegister as it was", () => {
    const r = withActions([act({ due_on: "2026-12-01", attempt: "try-1", reminder: "manual" })]);
    const old: any = projectRegister({ ok: true, value: r }, recordFor(), NOW);
    expect(old.value.actions).toEqual([{ category: "follow-up", owner: "maintainer", state: "open" }]);
    const v3 = proj(r);
    expect({ ...v3, actions: null, order: { ...v3.order, issues: null } }).toEqual({ ...old.value, actions: null, order: { ...old.value.order, issues: null } });
  });
  it("projects no canary", () => {
    const text = JSON.stringify([proj(canaryRegister()), sum(canaryRegister())]);
    for (const c of CAN) expect(text).not.toContain(c);
  });
});

describe("AC-3 resolution", () => {
  it("resolves only by the word resolved; a later due_on postpones", () => {
    expect(acts(withActions([act({ state: "done", due_on: "2020-01-01" })]))[0]).toMatchObject({ state: null, due: "overdue" });
    const s: any = sum(withActions([act({ state: "done", due_on: "2020-01-01" })]));
    expect(s.actions.entries[0].state).toBe("open");
    expect(acts(withActions([act({ due_on: "2026-12-24" })]))[0].due).toBe("today");
    expect(acts(withActions([act({ due_on: "2026-12-31" })]))[0].due).toBe("scheduled");
    expect(acts(withActions([act({ state: "open", due_on: "2020-01-01" })]))[0].due).toBe("overdue");
  });
});

describe("AC-4 version 3 of the summary", () => {
  const registers = (): unknown[] => [
    withActions([act({ due_on: "2026-12-01", reminder: "manual" }), act({ state: "resolved" })]), replacedRegister([act({ attempt: "a" })]), canaryRegister(),
  ];
  it("equals version 2 but for version, actions and issues", () => {
    for (const r of registers()) {
      const reg = { ok: true, value: r } as RegisterInput;
      const v2: any = summarizeV2({ now: NOW, record: recordFor(), register: projectRegister(reg, recordFor(), NOW) });
      const v3: any = summarizeV3({ now: NOW, record: recordFor(), register: projectRegisterV3(reg, recordFor(), NOW, RULE) });
      expect(Object.keys(v3)).toEqual(Object.keys(v2));
      expect(v3.version).toBe(3);
      for (const k of Object.keys(v2)) if (!["version", "actions", "issues"].includes(k)) expect(v3[k]).toEqual(v2[k]);
    }
  });
  it("reads every fixture, also after a JSON round trip, and refuses versions", () => {
    for (const r of registers()) {
      const s = sum(r);
      expect(readSummaryV3(s).ok).toBe(true);
      expect(readSummaryV3(JSON.parse(JSON.stringify(s))).ok).toBe(true);
      expect(readSummary(s)).toEqual({ ok: false, reason: "unsupported-version" });
      expect(readSummaryV2(s)).toEqual({ ok: false, reason: "unsupported-version" });
      expect(readSummaryV3({ ...s, version: 2 })).toEqual({ ok: false, reason: "unsupported-version" });
      expect(readSummaryV3({ ...s, version: 1 })).toEqual({ ok: false, reason: "unsupported-version" });
      expect(readSummaryV3({ ...s, extra: 1 })).toEqual({ ok: false, reason: "invalid" });
    }
    expect(readSummaryV3(null)).toEqual({ ok: false, reason: "not-an-object" });
  });
  it("refuses an entry that breaks the bounds", () => {
    const s: any = JSON.parse(JSON.stringify(sum(withActions([act({ due_on: "2026-12-01" })]))));
    expect(readSummaryV3(s).ok).toBe(true);
    s.actions.entries[0].overdue_days = 100;
    expect(readSummaryV3(s).ok).toBe(false);
    s.actions.entries[0].overdue_days = null;
    expect(readSummaryV3(s).ok).toBe(true);
    s.actions.entries[0].due = "today";
    s.actions.entries[0].overdue_days = 3;
    expect(readSummaryV3(s).ok).toBe(false);
  });
  it("sanitises each entry value and counts the replaced ones", () => {
    const bad = (e: Record<string, unknown>) => summarizeV3({ now: NOW, register: { ok: true, value: { actions: [e] } } as any }) as any;
    const s = bad({ category: "follow-up", owner: "maintainer", state: "open", overdue_days: 500, attempt: "x", reminder: "y", extra: 1 });
    expect(s.actions.entries[0]).toEqual({
      category: "follow-up", owner: "maintainer", state: "open", due: "unreadable", overdue_days: null, attempt: "unknown", reminder: "automatic",
    });
    expect(s.issues.find((i: any) => i.section === "actions" && i.code === "unrecognized-value").count).toBe(4);
    expect(s.issues.find((i: any) => i.section === "actions" && i.code === "unknown-key").count).toBe(1);
    const ok = bad({ category: "hold", owner: "shipper", state: "open", due: "overdue", overdue_days: 5, attempt: "earlier", reminder: "manual" });
    expect(ok.actions.entries[0].overdue_days).toBe(5);
    expect(bad({ category: "hold", owner: "shipper", state: "open", due: "today", overdue_days: 5, attempt: "none", reminder: "manual" }).actions.entries[0].overdue_days).toBeNull();
  });
  it("keeps a register of the maximum size within the summary bound", () => {
    const r = withActions([]);
    const one = { category: "follow-up", owner: "maintainer", state: "open", due_on: "2026-12-01", next: "x".repeat(200) };
    const sample = withActions(Array.from({ length: 100 }, () => ({ ...one })));
    const each = (Buffer.byteLength(stringify(sample)) - Buffer.byteLength(stringify(withActions([])))) / 100;
    for (let i = 0; i < Math.floor((MAX_REGISTER_BYTES - 8000) / each); i++) r.actions.push({ ...one });
    const dir = writeRegisterDir(r);
    const loaded = loadRegister(dir);
    expect(loaded.ok ? "ok" : loaded.reason).toBe("ok");
    const s = summarizeV3({ now: NOW, record: recordFor(), register: projectRegisterV3(loaded, recordFor(), NOW, RULE) });
    expect(Buffer.byteLength(JSON.stringify(s))).toBeLessThanOrEqual(MAX_SUMMARY_BYTES);
    expect(readSummaryV3(JSON.parse(JSON.stringify(s))).ok).toBe(true);
  }, 30000);
});

describe("AC-5 replacements", () => {
  it("keeps an earlier attempt's actions as earlier and leaves the replacement unknown", () => {
    const r = replacedRegister([act({ category: "placement-review", due_on: "2026-12-20", attempt: "a" }), act({ category: "hold", state: "resolved", attempt: "a" })]);
    const s: any = sum(r);
    expect(s.actions.entries.map((e: any) => e.attempt)).toEqual(["earlier", "earlier"]);
    expect(s.order.current.disposition).toBe("unknown");
    const r2 = replacedRegister([act({ category: "placement-review", due_on: "2026-12-20", attempt: "a" }), act({ category: "placement-review", due_on: "2026-12-20", attempt: "b" })]);
    expect((sum(r2) as any).actions.entries.map((e: any) => e.attempt)).toEqual(["earlier", "current"]);
    expect((sum(replacedRegister([act({ attempt: "nope" })])) as any).actions.entries[0].attempt).toBe("unknown");
  });
});

describe("AC-8 sensitive input", () => {
  const makeSources = (): RegisterInput[] => {
    return [
      { ok: true, value: canaryRegister() }, loadRegister(writeRegisterDir("a: [unclosed\n  - CANARY")), loadRegister(writeRegisterDir({ schema: "other", version: 1 })),
      loadRegister(writeRegisterDir({ schema: "panelator-hardware-register", version: 2 })), loadRegister(emptyDir()), loadRegister(`${emptyDir()}/nope`),
      loadRegister(canaryNamedDir(canaryRegister())), loadRegister(canaryNamedDir("unreadable")), loadRegister(canaryNamedDir("missing")),
      loadRegister(canaryNamedDir({ schema: "other", version: 1 })), loadRegister(canaryNamedDir("a: [unclosed")),
    ];
  };
  it("holds no canary, no date and no key for hostile or unreadable registers", () => {
    for (const src of makeSources()) {
      const s = summarizeV3({ now: NOW, record: recordFor(), register: projectRegisterV3(src, recordFor(), NOW, RULE) });
      const text = JSON.stringify(s);
      for (const c of CAN) {
        expect(text).not.toContain(c);
        expect(text).not.toContain(safeCanary(c));
      }
      expect(text).not.toContain("panelator-test-hwcheck");
      expect(text).not.toMatch(/due_on|resolution|next/);
      expect(readSummaryV3(JSON.parse(text)).ok).toBe(true);
      expect(JSON.stringify([s.actions, s.units, s.order])).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });
  it("projects no canary, no key and no date but order.current.observed_on", () => {
    const sources = makeSources();
    sources.forEach((src, i) => {
      const p = projectRegisterV3(src, recordFor(), NOW, RULE);
      const text = JSON.stringify(p);
      for (const c of CAN) {
        expect(text).not.toContain(c);
        expect(text).not.toContain(safeCanary(c));
      }
      expect(text).not.toContain("panelator-test-hwcheck");
      expect(text).not.toMatch(/"next"|resolution|extra\d|"id"|due_on/);
      const value: any = p.ok ? p.value : null;
      const observed = value?.order?.current?.observed_on ?? null;
      expect(text.match(/\d{4}-\d{2}-\d{2}/g) ?? []).toEqual(observed === null ? [] : [observed]);
      if (i === 0) expect(observed).toBe("2026-12-20");
    });
  });
});
