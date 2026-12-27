import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as M from "../src/evidence-summary.ts";
import { summarize, readSummary, type SummaryInput } from "../src/evidence-summary.ts";
import { baseRecord, canaryRecord, CANARIES, NOW, obs } from "./fixtures/records.ts";

const rec = (v: unknown = baseRecord()) => ({ ok: true as const, value: v });
const sum = (extra: Partial<SummaryInput> = {}, now = NOW) => summarize({ now, record: rec(), ...extra });
const avail = <T extends { status: "available" }>(s: T | M.Unavailable): T => {
  if (s.status !== "available") throw new Error("section unavailable");
  return s;
};
const at = (offsetS: number) => new Date(NOW.getTime() + offsetS * 1000).toISOString();
const rigWith = (patch: Record<string, unknown>) => {
  const r = baseRecord() as any;
  Object.assign(r.rig, patch);
  return r;
};
const protoWith = (patch: Record<string, unknown>) => {
  const r = baseRecord() as any;
  Object.assign(r.prototype, patch);
  return r;
};
const issueCount = (s: M.HardwareEvidenceSummary, section: string, code: string) =>
  s.issues.find((i) => i.section === section && i.code === code)?.count ?? 0;
const dayBefore = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString().slice(0, 10);

const allowed = new Set<string>([
  M.SCHEMA, "available", "unavailable",
  ...M.UNAVAILABLE_REASONS, ...M.FRESHNESS, ...M.DEVKITS, ...M.CONNECTIONS, ...M.OPTICAL_CHECKS, ...M.HOSTS,
  ...M.SERIAL_STATES, ...M.STAGES, ...M.GATE_STATES, ...M.ACTION_CATEGORIES, ...M.ACTION_OWNERS, ...M.ACTION_STATES,
  ...M.CONFLICTS, ...M.ISSUE_SECTIONS, ...M.ISSUE_CODES, "maintainer",
]);
const keys = new Set<string>([
  "schema", "version", "generated_at", "reported_wiring", "host_observation", "prototype", "actions", "units", "conflicts", "issues",
  "status", "reason", "source", "reported_on", "age_days", "freshness", "devkit", "connection", "carrier_attached", "panel_attached",
  "optical_checks", "serial", "latest", "last_candidate", "rejected", "other_host", "observed_at", "age_s", "revision", "stage",
  "checked_on", "requirements", "gates", "gates_not_passed", "user_soldering", "placements_per_board", "permitted_omissions",
  "entries", "truncated", "category", "owner", "state", "fabricated", "assembled", "received", "installed", "section", "code", "count",
  ...M.GATES,
]);
function walk(v: unknown, path = ""): void {
  if (typeof v === "string") {
    const ok = allowed.has(v) || /^\d{4}-\d{2}-\d{2}$/.test(v) || (/^[+-]?\d{4,6}-\d{2}-\d{2}T.*Z$/.test(v) && new Date(v).toISOString() === v && (/^\d/.test(v) || path === ".generated_at")) ||
      (path.endsWith(".revision") && /^[A-Z][0-9]{1,2}$/.test(v));
    if (!ok) throw new Error(`string not allowed at ${path}`);
  } else if (typeof v === "number") {
    if (!Number.isSafeInteger(v) || v < 0 || v > 9999) throw new Error(`number out of bounds at ${path}`);
  } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (!keys.has(k)) throw new Error(`key not allowed at ${path}`);
      walk(x, `${path}.${k}`);
    }
  }
}

afterEach(() => vi.restoreAllMocks());

describe("AC-1 shape", () => {
  it("has exactly the keys, schema, version and generated_at", () => {
    const s = sum();
    expect(Object.keys(s)).toEqual(["schema", "version", "generated_at", "reported_wiring", "host_observation", "prototype", "actions", "units", "conflicts", "issues"]);
    expect(s.schema).toBe("panelator-hardware-evidence");
    expect(s.version).toBe(1);
    expect(s.generated_at).toBe(NOW.toISOString());
  });
  it("an unavailable section has status and reason only", () => {
    const s = sum();
    expect(s.actions).toEqual({ status: "unavailable", reason: "no-producer" });
    expect(s.units).toEqual({ status: "unavailable", reason: "no-producer" });
    expect(s.host_observation).toEqual({ status: "unavailable", reason: "no-producer" });
  });
});

describe("AC-2 nothing is copied", () => {
  it("throws RangeError with a fixed message for an invalid now", () => {
    for (const now of [new Date(Number.NaN), "2026-01-01", 5, undefined] as unknown[]) {
      expect(() => summarize({ now: now as Date })).toThrow(new RangeError("now must be a valid Date"));
    }
  });
  it("walks every summary of odd input without throwing", () => {
    const weird: unknown[] = [null, 5, "x", [], [[]], {}, { a: 1 }, true, new Date(0), () => 1, [null], { __proto__: null }];
    for (const a of weird) for (const b of weird) {
      const s = summarize({ now: NOW, record: a as any, host_observations: b, actions: b, units: a });
      walk(s);
      expect(readSummary(s).ok).toBe(true);
    }
    walk(sum({ host_observations: [obs(at(-5))], actions: [{ category: "hold", owner: "maintainer", state: "resolved" }], units: { fabricated: 5 } }));
  });
});

describe("AC-3 unavailable sections", () => {
  it("absent record is no-producer", () => {
    const s = summarize({ now: NOW });
    expect(s.reported_wiring).toEqual({ status: "unavailable", reason: "no-producer" });
    expect(s.prototype).toEqual({ status: "unavailable", reason: "no-producer" });
  });
  it("a failed record carries its reason", () => {
    for (const reason of ["source-missing", "source-unreadable", "source-malformed"] as const) {
      const s = summarize({ now: NOW, record: { ok: false, reason } });
      expect(s.reported_wiring).toEqual({ status: "unavailable", reason });
      expect(s.prototype).toEqual({ status: "unavailable", reason });
    }
  });
  it("a record of the wrong shape is source-malformed", () => {
    for (const v of [null, [], "x", 3]) {
      const s = sum({ record: rec(v) });
      expect(s.reported_wiring).toMatchObject({ reason: "source-malformed" });
      expect(s.prototype).toMatchObject({ reason: "source-malformed" });
    }
    const s = summarize({ now: NOW, record: { ok: false, reason: "bogus" } as any });
    expect(s.prototype).toMatchObject({ reason: "source-malformed" });
  });
  it("a missing or malformed key is independent per section", () => {
    const s = sum({ record: rec({ prototype: "x" }) });
    expect(s.reported_wiring).toEqual({ status: "unavailable", reason: "source-missing" });
    expect(s.prototype).toEqual({ status: "unavailable", reason: "source-malformed" });
    const t = sum({ record: rec({ rig: [] }) });
    expect(t.reported_wiring).toMatchObject({ reason: "source-malformed" });
    expect(t.prototype).toMatchObject({ reason: "source-missing" });
    expect(t.conflicts).toEqual([]);
  });
  it("wrong types of the other inputs", () => {
    const s = sum({ host_observations: {}, actions: {}, units: [] });
    expect(s.host_observation).toMatchObject({ reason: "source-malformed" });
    expect(s.actions).toMatchObject({ reason: "source-malformed" });
    expect(s.units).toMatchObject({ reason: "source-malformed" });
    expect(s.conflicts).toEqual([]);
  });
});

describe("AC-4 reported wiring", () => {
  it("reads the six fields", () => {
    const w = avail(sum().reported_wiring);
    expect(w).toMatchObject({ source: "maintainer", reported_on: "2026-12-15", age_days: 9, freshness: "current", devkit: "ESP32-S3-N16R8", connection: "usb-only", carrier_attached: false, panel_attached: false, optical_checks: "unavailable" });
    expect(sum().issues).toEqual([]);
  });
  it("null attachment is unknown without an issue", () => {
    const s = sum({ record: rec(rigWith({ carrier_attached: null, panel_attached: null })) });
    expect(avail(s.reported_wiring)).toMatchObject({ carrier_attached: "unknown", panel_attached: "unknown" });
    expect(s.issues).toEqual([]);
  });
  it("absent, unlisted and extra keys count issues and never become false", () => {
    const r = rigWith({ devkit: "other", extra: 1, more: 2 }) as any;
    delete r.rig.connection;
    delete r.rig.panel_attached;
    r.rig.carrier_attached = "yes";
    const s = sum({ record: rec(r) });
    expect(avail(s.reported_wiring)).toMatchObject({ devkit: "unknown", connection: "unknown", panel_attached: "unknown", carrier_attached: "unknown" });
    expect(issueCount(s, "reported_wiring", "field-missing")).toBe(2);
    expect(issueCount(s, "reported_wiring", "unrecognized-value")).toBe(2);
    expect(issueCount(s, "reported_wiring", "unknown-key")).toBe(2);
  });
  it("an unlisted source is unknown", () => {
    expect(avail(sum({ record: rec(rigWith({ source: "someone" })) }).reported_wiring).source).toBe("unknown");
  });
  it("an unknown top-level key is counted under record", () => {
    const r = { ...baseRecord(), extra: 1 };
    expect(issueCount(sum({ record: rec(r) }), "record", "unknown-key")).toBe(1);
  });
});

describe("AC-5 source times", () => {
  it("a valid day stays ten characters", () => {
    expect(avail(sum().reported_wiring).reported_on).toBe("2026-12-15");
  });
  it.each([20261215, new Date(0), "2026-12-15T00:00:00Z", "2026-02-30", "2026-13-01", "26-12-15", "yesterday", "2026-12-15 "])("rejects day %s", (v) => {
    const s = sum({ record: rec(rigWith({ reported_on: v })) });
    const w = avail(s.reported_wiring);
    expect(w).toMatchObject({ reported_on: null, age_days: null, freshness: "unknown" });
    expect(issueCount(s, "reported_wiring", "time-malformed")).toBe(1);
  });
  it("an absent day is field-missing", () => {
    const r = baseRecord() as any;
    delete r.rig.reported_on;
    const s = sum({ record: rec(r) });
    expect(avail(s.reported_wiring).reported_on).toBeNull();
    expect(issueCount(s, "reported_wiring", "field-missing")).toBe(1);
  });
  it("instants: strict form, canonical output", () => {
    const s = sum({ host_observations: [obs("2026-12-24T11:59:00.5Z")] });
    expect(avail(s.host_observation).latest?.observed_at).toBe("2026-12-24T11:59:00.500Z");
    for (const v of ["2026-12-24T11:59:00+01:00", "2026-12-24T11:59:00", "2026-12-24 11:59:00Z", "2026-12-24T25:00:00Z", "2026-02-30T00:00:00Z", "2026-12-24T11:59:00.1234Z", 17, new Date(0), "now"]) {
      const t = sum({ host_observations: [obs(v as string)] });
      expect(avail(t.host_observation)).toMatchObject({ latest: null, rejected: 1 });
      expect(issueCount(t, "host_observation", "time-malformed")).toBe(1);
    }
  });
});

describe("AC-6 freshness of day sources", () => {
  it("wiring: 30 current, 31 stale", () => {
    expect(avail(sum({ record: rec(rigWith({ reported_on: dayBefore(30) })) }).reported_wiring)).toMatchObject({ age_days: 30, freshness: "current" });
    expect(avail(sum({ record: rec(rigWith({ reported_on: dayBefore(31) })) }).reported_wiring)).toMatchObject({ age_days: 31, freshness: "stale" });
  });
  it("prototype: 14 current, 15 stale", () => {
    expect(avail(sum({ record: rec(protoWith({ checked_on: dayBefore(14) })) }).prototype)).toMatchObject({ age_days: 14, freshness: "current" });
    expect(avail(sum({ record: rec(protoWith({ checked_on: dayBefore(15) })) }).prototype)).toMatchObject({ age_days: 15, freshness: "stale" });
  });
  it("tomorrow is age 0, two days ahead is unknown with an issue", () => {
    expect(avail(sum({ record: rec(rigWith({ reported_on: dayBefore(-1) })) }).reported_wiring)).toMatchObject({ age_days: 0, freshness: "current" });
    const s = sum({ record: rec(rigWith({ reported_on: dayBefore(-2) })) });
    expect(avail(s.reported_wiring)).toMatchObject({ reported_on: dayBefore(-2), age_days: null, freshness: "unknown" });
    expect(issueCount(s, "reported_wiring", "time-in-future")).toBe(1);
  });
  it("a stale report keeps every value", () => {
    const fresh = avail(sum().reported_wiring);
    const stale = avail(sum({ record: rec(rigWith({ reported_on: "2020-01-01" })) }).reported_wiring);
    expect({ ...stale, reported_on: 0, age_days: 0, freshness: 0 }).toEqual({ ...fresh, reported_on: 0, age_days: 0, freshness: 0 });
  });
});

describe("AC-7 optical checks", () => {
  const optical = (patch: Record<string, unknown>) => avail(sum({ record: rec(rigWith(patch)) }).reported_wiring).optical_checks;
  it("no panel is unavailable at any age", () => {
    expect(optical({})).toBe("unavailable");
    expect(optical({ reported_on: "2001-01-01" })).toBe("unavailable");
  });
  it("a current positive report without conflict is reported-available", () => {
    expect(optical({ connection: "external-power", panel_attached: true })).toBe("reported-available");
  });
  it("everything else is unknown", () => {
    expect(optical({ connection: "external-power", panel_attached: true, reported_on: dayBefore(31) })).toBe("unknown");
    expect(optical({ connection: "external-power", panel_attached: true, reported_on: "bad" })).toBe("unknown");
    expect(optical({ connection: "usb-only", panel_attached: true })).toBe("unknown");
    expect(optical({ panel_attached: null })).toBe("unknown");
  });
  it("no host observation changes it", () => {
    const s = sum({ host_observations: [obs(at(-1))], record: rec(rigWith({ connection: "external-power", panel_attached: null })) });
    expect(avail(s.reported_wiring).optical_checks).toBe("unknown");
  });
});

describe("AC-8 host observations", () => {
  const host = (list: unknown[]) => avail(sum({ host_observations: list }).host_observation);
  it("empty array", () => {
    expect(host([])).toEqual({ status: "available", serial: "unknown", freshness: "unknown", latest: null, last_candidate: null, rejected: 0, other_host: 0 });
  });
  it("900 s current, 901 s stale", () => {
    expect(host([obs(at(-900))])).toMatchObject({ freshness: "current", serial: "candidate", latest: { age_s: 900 } });
    expect(host([obs(at(-901))])).toMatchObject({ freshness: "stale", serial: "unknown", latest: { serial: "candidate", age_s: 901 } });
  });
  it("120 s ahead is accepted with age 0, 121 s is rejected", () => {
    expect(host([obs(at(120))])).toMatchObject({ latest: { age_s: 0 }, rejected: 0, freshness: "current" });
    const s = sum({ host_observations: [obs(at(121))] });
    expect(avail(s.host_observation)).toMatchObject({ latest: null, rejected: 1 });
    expect(issueCount(s, "host_observation", "time-in-future")).toBe(1);
  });
  it("cloud-runner entries are counted and used for nothing", () => {
    expect(host([obs(at(-1), "absent", "cloud-runner"), obs("bad", "x", "cloud-runner")])).toMatchObject({ other_host: 2, rejected: 0, latest: null });
  });
  it("other entries are rejected with an issue", () => {
    const s = sum({ host_observations: [null, 4, obs(at(-1), "weird"), obs(at(-1), "absent", "laptop"), { host: "rig-host", observed_at: at(-1) }] });
    expect(avail(s.host_observation)).toMatchObject({ rejected: 5, latest: null });
    expect(issueCount(s, "host_observation", "entry-malformed")).toBe(5);
  });
  it("an offline host keeps its last observations", () => {
    const h = host([obs(at(-100000), "candidate"), obs(at(-90000), "absent")]);
    expect(h).toMatchObject({ serial: "unknown", freshness: "stale", latest: { serial: "absent" }, last_candidate: { age_s: 100000 } });
  });
  it("last_candidate can be older than latest", () => {
    expect(host([obs(at(-50), "absent"), obs(at(-500), "candidate")])).toMatchObject({ serial: "absent", last_candidate: { observed_at: at(-500), age_s: 500 } });
  });
  it("is independent of order", () => {
    const entries = [obs(at(-10), "absent"), obs(at(-20), "candidate"), obs(at(-30), "ambiguous"), obs(at(-10), "absent"), obs("x"), obs(at(-5), "candidate", "cloud-runner")];
    const perms = (a: unknown[]): unknown[][] => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
    const base = sum({ host_observations: entries });
    for (const p of perms(entries)) expect(sum({ host_observations: p })).toEqual(base);
    expect(avail(base.host_observation).latest?.age_s).toBe(10);
  });
  it("a disagreement at the greatest instant", () => {
    const s = sum({ host_observations: [obs(at(-10), "candidate"), obs(at(-10), "absent"), obs(at(-20), "candidate")] });
    expect(avail(s.host_observation)).toMatchObject({ serial: "unknown", latest: { serial: "unknown" }, last_candidate: { age_s: 20 } });
    expect(s.conflicts).toEqual(["host-observations-disagree"]);
  });
  it("identical duplicates are one observation", () => {
    expect(sum({ host_observations: [obs(at(-10)), obs(at(-10))] }).conflicts).toEqual([]);
  });
  it("caps counts at 999", () => {
    const many = Array.from({ length: 1500 }, () => obs(at(-1), "x"));
    const s = sum({ host_observations: [...many, ...Array.from({ length: 1200 }, () => obs(at(-1), "absent", "cloud-runner"))] });
    expect(avail(s.host_observation)).toMatchObject({ rejected: 999, other_host: 999 });
    expect(issueCount(s, "host_observation", "entry-malformed")).toBe(999);
  });
});

describe("AC-9 prototype", () => {
  const proto = (patch: Record<string, unknown>) => sum({ record: rec(protoWith(patch)) });
  it("reads the A2 record", () => {
    const s = sum();
    const p = avail(s.prototype);
    expect(p).toMatchObject({ revision: "A2", stage: "awaiting-manufacturer", checked_on: "2026-12-15", age_days: 9, freshness: "current", requirements: { user_soldering: false, placements_per_board: 52, permitted_omissions: 0 } });
    expect(Object.keys(p.gates)).toEqual([...M.GATES]);
    expect(p.gates).toMatchObject({ placement_preview: "preliminary", receipt: "pending", optical_validation: "untested", local_design_checks: "passed" });
    expect(p.gates_not_passed).toBe(9);
    expect(s.issues).toEqual([]);
  });
  it("maps every evidence word", () => {
    const words: Record<string, string> = { passed: "passed", confirmed: "passed", failed: "failed", pending: "pending", unconfirmed: "pending", "preliminary-only": "preliminary", untested: "untested", deferred: "deferred", unavailable: "unavailable", odd: "unknown" };
    for (const [w, g] of Object.entries(words)) {
      const r = baseRecord() as any;
      r.prototype.evidence.local_design_checks = w;
      const s = sum({ record: rec(r) });
      expect(avail(s.prototype).gates.local_design_checks).toBe(g);
      expect(issueCount(s, "prototype", "unrecognized-value")).toBe(g === "unknown" ? 1 : 0);
    }
  });
  it("absent gate is unknown, never passed", () => {
    const r = baseRecord() as any;
    delete r.prototype.evidence.local_design_checks;
    const s = sum({ record: rec(r) });
    expect(avail(s.prototype).gates.local_design_checks).toBe("unknown");
    expect(avail(s.prototype).gates_not_passed).toBe(10);
    expect(issueCount(s, "prototype", "field-missing")).toBe(1);
  });
  it("absent and non-mapping requirements and evidence", () => {
    for (const key of ["requirements", "evidence"]) {
      const a = baseRecord() as any;
      delete a.prototype[key];
      const sa = sum({ record: rec(a) });
      expect(issueCount(sa, "prototype", "field-missing")).toBe(1);
      const b = baseRecord() as any;
      b.prototype[key] = [1];
      const sb = sum({ record: rec(b) });
      expect(issueCount(sb, "prototype", "unrecognized-value")).toBe(1);
      expect(sb.prototype.status).toBe("available");
    }
    const a = baseRecord() as any;
    delete a.prototype.requirements;
    expect(avail(sum({ record: rec(a) }).prototype).requirements).toEqual({ user_soldering: "unknown", placements_per_board: null, permitted_omissions: null });
  });
  it("requirement values", () => {
    const r = baseRecord() as any;
    r.prototype.requirements = { user_soldering: "no", placements_per_board: 10000 };
    const s = sum({ record: rec(r) });
    expect(avail(s.prototype).requirements).toEqual({ user_soldering: "unknown", placements_per_board: null, permitted_omissions: null });
    expect(issueCount(s, "prototype", "unrecognized-value")).toBe(2);
    expect(issueCount(s, "prototype", "field-missing")).toBe(1);
  });
  it("revision and stage", () => {
    expect(avail(proto({ revision: "B12", stage: "shipped" }).prototype)).toMatchObject({ revision: "B12", stage: "shipped" });
    const s = proto({ revision: "a2", stage: "new-word" });
    expect(avail(s.prototype)).toMatchObject({ revision: "unknown", stage: "unknown" });
    expect(issueCount(s, "prototype", "unrecognized-value")).toBe(2);
    const r = baseRecord() as any;
    delete r.prototype.revision;
    delete r.prototype.stage;
    expect(issueCount(sum({ record: rec(r) }), "prototype", "field-missing")).toBe(2);
  });
  it("skipped keys are silent, other keys are unknown-key", () => {
    expect(sum().issues).toEqual([]);
    const r = baseRecord() as any;
    r.prototype.zzz = 1;
    r.prototype.requirements.yyy = 1;
    r.prototype.evidence.xxx = 1;
    expect(issueCount(sum({ record: rec(r) }), "prototype", "unknown-key")).toBe(3);
  });
  it("a result before receipt is a conflict and changes no gate", () => {
    const r = baseRecord() as any;
    r.prototype.evidence.fit_and_polarity = "failed";
    const s = sum({ record: rec(r) });
    expect(s.conflicts).toEqual(["prototype-result-before-receipt"]);
    expect(avail(s.prototype).gates.fit_and_polarity).toBe("failed");
    r.prototype.evidence.receipt = "confirmed";
    expect(sum({ record: rec(r) }).conflicts).toEqual([]);
  });
});

describe("AC-10 actions", () => {
  const acts = (a: unknown) => sum({ actions: a });
  it("builds entries and substitutes", () => {
    const s = acts([{ category: "hold", owner: "shipper", state: "resolved" }, { category: "free text", owner: 3, extra: 1 }, "x", {}]);
    expect(avail(s.actions)).toEqual({
      status: "available", truncated: false,
      entries: [
        { category: "hold", owner: "shipper", state: "resolved" },
        { category: "other", owner: "unknown", state: "open" },
        { category: "other", owner: "unknown", state: "open" },
      ],
    });
    expect(issueCount(s, "actions", "entry-malformed")).toBe(1);
    expect(issueCount(s, "actions", "unknown-key")).toBe(1);
    expect(issueCount(s, "actions", "unrecognized-value")).toBe(6);
  });
  it("keeps 16 and counts the rest", () => {
    const s = acts(Array.from({ length: 20 }, () => ({ category: "hold", owner: "maintainer", state: "open" })));
    expect(avail(s.actions)).toMatchObject({ truncated: true });
    expect(avail(s.actions).entries).toHaveLength(16);
    expect(issueCount(s, "actions", "truncated")).toBe(4);
    expect(avail(acts(Array.from({ length: 16 }, () => ({}))).actions).truncated).toBe(false);
  });
});

describe("AC-11 units", () => {
  const u = (x: unknown) => sum({ units: x });
  it("five fabricated, two assembled is no conflict and has no total", () => {
    const s = u({ fabricated: 5, assembled: 2 });
    expect(avail(s.units)).toEqual({ status: "available", fabricated: 5, assembled: 2, received: null, installed: null });
    expect(s.conflicts).toEqual([]);
    expect(JSON.stringify(s.units)).not.toMatch(/\b7\b/);
  });
  it("absent and null are null without an issue; bad values are an issue", () => {
    const s = u({ fabricated: null, assembled: 1000, received: -1, installed: 1.5, extra: 1 });
    expect(avail(s.units)).toEqual({ status: "available", fabricated: null, assembled: null, received: null, installed: null });
    expect(issueCount(s, "units", "unrecognized-value")).toBe(3);
    expect(issueCount(s, "units", "unknown-key")).toBe(1);
    expect(u({}).issues).toEqual([]);
  });
  it("conflicts", () => {
    expect(u({ fabricated: 2, assembled: 3 }).conflicts).toEqual(["units-exceed-fabricated"]);
    expect(u({ fabricated: 2, received: 3 }).conflicts).toEqual(["units-exceed-fabricated"]);
    expect(u({ fabricated: 5, received: 2, installed: 3 }).conflicts).toEqual(["units-installed-exceed-received"]);
    expect(u({ assembled: 3, installed: 3 }).conflicts).toEqual([]);
    expect(avail(u({ fabricated: 2, assembled: 3 }).units)).toMatchObject({ fabricated: 2, assembled: 3 });
  });
});

describe("AC-12 reported against observed", () => {
  const with_ = (patch: Record<string, unknown>, serial: string, ageS = 10) =>
    sum({ record: rec(rigWith(patch)), host_observations: [obs(at(-ageS), serial)] });
  it("usb-only reported, absent observed", () => {
    const s = with_({}, "absent");
    expect(s.conflicts).toEqual(["reported-usb-observed-absent"]);
    expect(avail(s.reported_wiring).connection).toBe("usb-only");
    expect(avail(s.host_observation).serial).toBe("absent");
  });
  it("disconnected reported, candidate observed", () => {
    expect(with_({ connection: "disconnected" }, "candidate").conflicts).toEqual(["reported-disconnected-observed-candidate"]);
  });
  it("neither with a stale, unknown or unavailable side, or ambiguous serial", () => {
    expect(with_({}, "absent", 901).conflicts).toEqual([]);
    expect(with_({ reported_on: dayBefore(31) }, "absent").conflicts).toEqual([]);
    expect(with_({ reported_on: "bad" }, "absent").conflicts).toEqual([]);
    expect(with_({}, "ambiguous").conflicts).toEqual([]);
    expect(with_({}, "unknown").conflicts).toEqual([]);
    expect(sum({ record: undefined, host_observations: [obs(at(-1), "absent")] }).conflicts).toEqual([]);
    expect(sum({ record: rec(rigWith({})) }).conflicts).toEqual([]);
  });
  it("usb-only with an attachment at any age, in list order without repeats", () => {
    const s = sum({ record: rec(rigWith({ carrier_attached: true, reported_on: "2001-01-01" })), host_observations: [obs(at(-1), "absent")] });
    expect(s.conflicts).toEqual(["wiring-usb-only-with-attachment"]);
    const t = sum({ record: rec(rigWith({ panel_attached: true })), host_observations: [obs(at(-1), "absent")], units: { fabricated: 1, assembled: 2 } });
    expect(t.conflicts).toEqual(["wiring-usb-only-with-attachment", "reported-usb-observed-absent", "units-exceed-fabricated"]);
  });
});

describe("AC-13 issues", () => {
  it("sorted by section then code, counts capped, no names or values", () => {
    const s = sum({
      record: rec({ ...baseRecord(), z: 1 }),
      units: { a: 1, b: 2 },
      actions: Array.from({ length: 1100 }, () => 1),
      host_observations: [obs("bad")],
    });
    expect(s.issues).toEqual([
      { section: "record", code: "unknown-key", count: 1 },
      { section: "host_observation", code: "time-malformed", count: 1 },
      { section: "actions", code: "entry-malformed", count: 999 },
      { section: "units", code: "unknown-key", count: 2 },
    ]);
  });
});

describe("AC-14 sensitive input and the bound", () => {
  const streams = () => [
    ...(["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {})),
    vi.spyOn(process.stdout, "write").mockImplementation(() => true),
    vi.spyOn(process.stderr, "write").mockImplementation(() => true),
  ];
  it("no canary reaches the summary or the streams", () => {
    const spies = streams();
    const canaryMap = Object.fromEntries(CANARIES.map((c) => [c, c]));
    const c = (i: number) => CANARIES[i % CANARIES.length]!;
    const s = summarize({
      now: NOW,
      record: rec(canaryRecord()),
      host_observations: [
        { host: c(1), observed_at: c(2), serial: c(3) },
        { host: "rig-host", observed_at: at(-1), serial: c(4) },
        { host: "rig-host", observed_at: at(-1), serial: "absent", [c(5)]: c(6) },
        { c: [c(7), { d: c(8) }] },
        c(0),
      ],
      actions: [{ category: c(1), owner: c(2), state: c(3), [c(4)]: c(5) }, c(6), [c(7)]],
      units: { fabricated: c(1), assembled: c(2), received: c(3), installed: c(4), ...canaryMap },
    });
    walk(s);
    const text = JSON.stringify(s);
    for (const k of CANARIES) expect(text).not.toContain(k);
    const written = spies.flatMap((p) => p.mock.calls.map((a) => JSON.stringify(a)));
    expect(written).toEqual([]);
    expect(readSummary(s).ok).toBe(true);
  });
  it("large inputs stay within MAX_SUMMARY_BYTES", () => {
    const big = "é".repeat(1_000_000);
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, big.slice(0, 10)]));
    const r = baseRecord() as any;
    for (const p of [r, r.rig, r.prototype, r.prototype.requirements, r.prototype.evidence]) Object.assign(p, many(1000));
    r.prototype.revision = big;
    r.prototype.stage = big;
    const s = summarize({
      now: NOW, record: rec(r),
      host_observations: Array.from({ length: 10000 }, (_, i) => obs(at(-i), i % 2 ? big : "absent")),
      actions: Array.from({ length: 1000 }, () => ({ category: big, ...many(1000) })),
      units: { fabricated: big, ...many(1000) },
    });
    expect(Buffer.byteLength(JSON.stringify(s), "utf8")).toBeLessThanOrEqual(M.MAX_SUMMARY_BYTES);
    expect(readSummary(JSON.parse(JSON.stringify(s))).ok).toBe(true);
  });
});

describe("AC-15 readSummary", () => {
  const fixtures = () => [
    summarize({ now: NOW }),
    sum(),
    sum({ host_observations: [obs(at(-5)), obs(at(-5), "absent")], actions: [{ category: "hold" }], units: { fabricated: 5, assembled: 2 } }),
    summarize({ now: NOW, record: { ok: false, reason: "source-missing" } }),
    sum({ record: rec(canaryRecord()) }),
  ];
  it("accepts every fixture, also after a JSON round trip", () => {
    for (const s of fixtures()) {
      expect(readSummary(s)).toEqual({ ok: true, summary: s });
      expect(readSummary(JSON.parse(JSON.stringify(s))).ok).toBe(true);
    }
  });
  it("refuses an extra key at each level whole", () => {
    const s = sum({ host_observations: [obs(at(-5)), obs(at(-90000))], actions: [{}], units: {} }) as any;
    const paths = [[], ["reported_wiring"], ["host_observation"], ["host_observation", "latest"], ["host_observation", "last_candidate"], ["prototype"], ["prototype", "requirements"], ["prototype", "gates"], ["actions"], ["actions", "entries", 0], ["units"]];
    for (const p of paths) {
      const c = structuredClone(s);
      let o = c;
      for (const k of p) o = o[k];
      o.extra = 1;
      expect(readSummary(c)).toEqual({ ok: false, reason: "invalid" });
    }
    const c = structuredClone(s);
    c.issues = [{ section: "units", code: "unknown-key", count: 1, extra: 1 }];
    expect(readSummary(c).ok).toBe(false);
  });
  it("refuses a wrong member, format, bound and length", () => {
    const base = sum({ actions: [], units: { fabricated: 1 }, host_observations: [] }) as any;
    const bad: ((s: any) => void)[] = [
      (s) => (s.reported_wiring.devkit = "x"),
      (s) => (s.reported_wiring.reported_on = "2026-12-15T00:00:00Z"),
      (s) => (s.reported_wiring.age_days = -1),
      (s) => (s.generated_at = "2026-12-24"),
      (s) => (s.prototype.revision = "a2"),
      (s) => (s.prototype.gates_not_passed = 12),
      (s) => (s.units.fabricated = 1000),
      (s) => (s.host_observation.rejected = 1000),
      (s) => (s.actions.entries = Array.from({ length: 17 }, () => ({ category: "hold", owner: "unknown", state: "open" }))),
      (s) => (s.actions.entries = [{ category: "x", owner: "unknown", state: "open" }]),
      (s) => (s.conflicts = ["units-exceed-fabricated", "units-exceed-fabricated"]),
      (s) => (s.conflicts = ["units-exceed-fabricated", "wiring-usb-only-with-attachment"]),
      (s) => (s.conflicts = ["nope"]),
      (s) => (s.issues = [{ section: "units", code: "unknown-key", count: 0 }]),
      (s) => (s.issues = [{ section: "units", code: "unknown-key", count: 1 }, { section: "record", code: "unknown-key", count: 1 }]),
      (s) => (s.issues = Array.from({ length: 43 }, () => ({ section: "units", code: "truncated", count: 1 }))),
      (s) => (s.units = { status: "unavailable", reason: "nope" }),
      (s) => (s.units = { status: "unavailable", reason: "no-producer", extra: 1 }),
      (s) => delete s.prototype.gates.receipt,
      (s) => (s.schema = "other"),
    ];
    for (const f of bad) {
      const c = structuredClone(base);
      f(c);
      expect(readSummary(c).ok).toBe(false);
    }
  });
  it("gives the three refusal reasons and nothing of the value", () => {
    for (const v of [null, 3, "x", [], new Date(), undefined]) expect(readSummary(v)).toEqual({ ok: false, reason: "not-an-object" });
    expect(readSummary({ schema: M.SCHEMA, version: 2, canary: CANARIES[0] })).toEqual({ ok: false, reason: "unsupported-version" });
    expect(readSummary({ schema: M.SCHEMA })).toEqual({ ok: false, reason: "unsupported-version" });
    const r = readSummary({ schema: "x", version: 1, canary: CANARIES[0] });
    expect(r).toEqual({ ok: false, reason: "invalid" });
    expect(JSON.stringify(r)).not.toContain("CANARY");
  });
  it("never throws on hostile objects", () => {
    const hostile = { get schema() { throw new Error("boom"); } };
    expect(readSummary(hostile)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("AC-16 the deterministic clock", () => {
  it("system time does not matter", () => {
    const input = { now: NOW, record: rec(), host_observations: [obs(at(-10))], units: { fabricated: 1 } };
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("1999-01-01T00:00:00Z"));
      const a = summarize(input);
      vi.setSystemTime(new Date("2090-06-06T00:00:00Z"));
      expect(summarize(input)).toEqual(a);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("AC-18 no access and no effect", () => {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
  const specifiers = (file: string) => {
    const text = readFileSync(join(dir, file), "utf8");
    return [...text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm)].map((m) => m[1]!);
  };
  it("imports only each other, yaml and node:fs", () => {
    expect(specifiers("evidence-summary.ts")).toEqual([]);
    const pr = specifiers("public-record.ts").sort();
    expect(pr).toEqual(["./evidence-summary.ts", "node:fs", "yaml"]);
  });
  it("reads no environment and starts no process", () => {
    for (const f of ["evidence-summary.ts", "public-record.ts"]) {
      const text = readFileSync(join(dir, f), "utf8");
      expect(text).not.toMatch(/process\.env|child_process|node:net|node:http|spawn\(|writeFile|createServer/);
    }
  });
});

describe("AC-15 generated_at of an extended year", () => {
  const years = [-1, 0, 9999, 10000];
  for (const y of years) {
    it(`reads year ${y}`, () => {
      const now = new Date(Date.UTC(2000, 0, 1));
      now.setUTCFullYear(y);
      const s = sum({ record: undefined }, now);
      expect(s.generated_at).toBe(now.toISOString());
      walk(s);
      expect(readSummary(s)).toEqual({ ok: true, summary: s });
      expect(readSummary(JSON.parse(JSON.stringify(s))).ok).toBe(true);
    });
  }
  it("refuses a malformed generated_at", () => {
    const s = sum() as any;
    for (const g of ["+010000-01-01T00:00:00Z", "-000000-01-01T00:00:00.000Z", "+012345-13-01T00:00:00.000Z", "+10000-01-01T00:00:00.000Z", "+275761-01-01T00:00:00.000Z", "+999999-01-01T00:00:00.000Z", "2026-12-24T00:00:00Z", "", 5, null]) {
      expect(readSummary({ ...s, generated_at: g })).toEqual({ ok: false, reason: "invalid" });
    }
  });
  it("keeps the four-digit restriction on observed_at", () => {
    const o = { host: "rig-host", observed_at: "+010000-01-01T00:00:00.000Z", serial: "candidate" };
    const s = sum({ host_observations: [o] }) as any;
    expect(s.host_observation.rejected).toBe(1);
    const t = sum({ host_observations: [] }) as any;
    t.host_observation.latest = { observed_at: "+010000-01-01T00:00:00.000Z", serial: "candidate", age_s: 0 };
    expect(readSummary(t).ok).toBe(false);
  });
});
