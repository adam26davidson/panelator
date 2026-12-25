// Reads the snapshot's `hardware` key defensively (spec 446 AC-8). Every string that reaches the page is a key of
// the label table or the marker "?" (not recognised); instants and days are checked and then formatted with the
// console's date formatting; numbers are integers or null. Extra keys are never read, and nothing here throws.
import type { ConsoleState } from "../../shared/api/types.ts";
import { dayMonth, duration, when } from "../../shared/lib/format.ts";
import { WORDS } from "./words.tsx";

const FRESH_S = 1800;
export const BAD = "?";

type Obj = Record<string, unknown>;
const rec = (v: unknown): Obj | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null);
const own = (o: Obj | null, k: string): unknown => (o !== null && Object.hasOwn(o, k) ? o[k] : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** A key of the table, or "?". */
const pick = (table: object, v: unknown): string => (typeof v === "string" && Object.hasOwn(table, v) ? v : BAD);
const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 2147483647 ? v : null;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const instant = (v: unknown): string | null =>
  typeof v === "string" && INSTANT.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
const day = (v: unknown): string | null =>
  typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
const tri = (v: unknown): boolean | string => (v === true || v === false ? v : v === "unknown" ? "unknown" : BAD);
const fresh = (v: unknown): string => pick({ current: 1, stale: 1, unknown: 1 }, v);
const days = (n: number | null): string | null =>
  n === null ? null : n === 0 ? "today" : n === 1 ? "1 day" : `${n} days`;
const seconds = (n: number | null): string | null => (n === null ? null : duration(n));
const dayText = (d: string | null): string | null => (d === null ? null : `${dayMonth(d)} ${d.slice(0, 4)}`);
const keyed = <T>(table: object, src: Obj | null, f: (v: unknown) => T): Record<string, T> =>
  Object.fromEntries(Object.keys(table).map((k) => [k, f(own(src, k))]));

interface Missing {
  status: "unavailable";
  reason: string;
}
type Sec<T> = ({ status: "available" } & T) | Missing;

interface Wiring {
  source: string;
  reported_on: string | null;
  age: string | null;
  freshness: string;
  devkit: string;
  connection: string;
  carrier: boolean | string;
  panel: boolean | string;
  optical: string;
}
interface Host {
  serial: string;
  freshness: string;
  latest: { at: string; serial: string; age: string | null } | null;
  last_candidate: { at: string; age: string | null } | null;
  rejected: number | null;
  other_host: number | null;
}
interface Prototype {
  revision: string | null;
  stage: string;
  checked_on: string | null;
  age: string | null;
  freshness: string;
  soldering: boolean | string;
  placements: number | null;
  omissions: number | null;
  gates: Record<string, string>;
}
export interface Action {
  category: string;
  owner: string;
  state: string;
  due: string;
  overdue_days: number | null;
  attempt: string;
  reminder: string;
}
interface Order {
  attempts: number | null;
  replaced: number | null;
  current: null | {
    disposition: string;
    batch: string;
    fabrication: string;
    assembly: string;
    shipment: string;
    replaces: boolean;
    pkg: string;
    evidence: Record<string, string>;
    age: string | null;
    freshness: string;
  };
}
interface Reconciliation {
  checks: Record<string, { state: string; reasons: string[] }>;
  counts: Record<string, number | null>;
  age: string | null;
  freshness: string;
}
interface Acceptance {
  other_attempts: number | null;
  current: null | {
    registered: number | null;
    assembled: number | null;
    bare: number | null;
    reworked: number | null;
    assigned: Record<string, number | null>;
    checks: Record<string, Record<string, number | null>>;
    passing: number | null;
    qualification: string;
    evidence_after: boolean;
    age: string | null;
    freshness: string;
  };
  readiness: Record<string, string>;
}
export interface Evidence {
  made: string;
  made_ms: number | null;
  wiring: Sec<Wiring>;
  host: Sec<Host>;
  prototype: Sec<Prototype>;
  actions: Sec<{ entries: Action[]; truncated: boolean }>;
  units: Sec<{
    fabricated: number | null;
    assembled: number | null;
    received: number | null;
    installed: number | null;
  }>;
  order: Sec<Order>;
  reconciliation: Sec<Reconciliation>;
  acceptance: Sec<Acceptance>;
  conflicts: string[];
  issues: { section: string; code: string; count: number | null }[];
  runs: { serial: string; from: string; to: string; count: number }[];
  kept: number;
}
type Read = { state: "ok"; at: string | null } | { state: "failed"; at: string | null; reason: string };
type Old = "failed" | "age" | "future" | "stale-snapshot" | null;
export interface Hardware {
  read: Read;
  evidence: Evidence | null;
  old: Old;
}

function section<T>(raw: unknown, f: (o: Obj) => T): Sec<T> {
  const o = rec(raw);
  if (o === null) return { status: "unavailable", reason: BAD };
  if (own(o, "status") === "unavailable")
    return { status: "unavailable", reason: pick(WORDS.unavailable, own(o, "reason")) };
  if (own(o, "status") !== "available") return { status: "unavailable", reason: BAD };
  return { status: "available", ...f(o) };
}

function evidence(raw: unknown): Evidence | null {
  const d = rec(raw);
  const s = rec(own(d, "summary"));
  if (d === null || s === null) return null;
  const made = instant(own(s, "generated_at"));
  const obs = list(own(d, "observations"))
    .flatMap((o) => {
      const at = instant(own(rec(o), "observed_at"));
      return at === null ? [] : [{ at, serial: pick(WORDS.serial, own(rec(o), "serial")) }];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const runs: Evidence["runs"] = [];
  for (const o of obs) {
    const last = runs[runs.length - 1];
    if (last && last.serial === o.serial) {
      last.from = o.at;
      last.count += 1;
    } else runs.push({ serial: o.serial, from: o.at, to: o.at, count: 1 });
  }
  const text = (iso: string) => when(iso);
  return {
    made: made === null ? "at a time not recorded" : text(made),
    made_ms: made === null ? null : Date.parse(made),
    wiring: section(own(s, "reported_wiring"), (w) => ({
      source: pick(WORDS.source, own(w, "source")),
      reported_on: dayText(day(own(w, "reported_on"))),
      age: days(int(own(w, "age_days"))),
      freshness: fresh(own(w, "freshness")),
      devkit: pick(WORDS.devkit, own(w, "devkit")),
      connection: pick(WORDS.connection, own(w, "connection")),
      carrier: tri(own(w, "carrier_attached")),
      panel: tri(own(w, "panel_attached")),
      optical: pick(WORDS.optical, own(w, "optical_checks")),
    })),
    host: section(own(s, "host_observation"), (h) => {
      const l = rec(own(h, "latest"));
      const c = rec(own(h, "last_candidate"));
      const lat = instant(own(l, "observed_at"));
      const cat = instant(own(c, "observed_at"));
      return {
        serial: pick(WORDS.serial, own(h, "serial")),
        freshness: fresh(own(h, "freshness")),
        latest:
          lat === null
            ? null
            : { at: text(lat), serial: pick(WORDS.serial, own(l, "serial")), age: seconds(int(own(l, "age_s"))) },
        last_candidate: cat === null ? null : { at: text(cat), age: seconds(int(own(c, "age_s"))) },
        rejected: int(own(h, "rejected")),
        other_host: int(own(h, "other_host")),
      };
    }),
    prototype: section(own(s, "prototype"), (p) => {
      const rq = rec(own(p, "requirements"));
      const gates = rec(own(p, "gates"));
      const rev = own(p, "revision");
      return {
        revision: typeof rev === "string" && /^[A-Z][0-9]{1,2}$/.test(rev) ? rev : null,
        stage: pick(WORDS.stage, own(p, "stage")),
        checked_on: dayText(day(own(p, "checked_on"))),
        age: days(int(own(p, "age_days"))),
        freshness: fresh(own(p, "freshness")),
        soldering: tri(own(rq, "user_soldering")),
        placements: int(own(rq, "placements_per_board")),
        omissions: int(own(rq, "permitted_omissions")),
        gates: keyed(WORDS.gate, gates, (v) => pick(STATES_GATE, v)),
      };
    }),
    actions: section(own(s, "actions"), (a) => ({
      entries: list(own(a, "entries"))
        .slice(0, 16)
        .map((x) => {
          const e = rec(x);
          return {
            category: pick(WORDS.category, own(e, "category")),
            owner: pick(WORDS.owner, own(e, "owner")),
            state: pick(STATES_ACTION, own(e, "state")),
            due: pick(STATES_DUE, own(e, "due")),
            overdue_days: int(own(e, "overdue_days")),
            attempt: pick(WORDS.attempt, own(e, "attempt")),
            reminder: pick(WORDS.reminder, own(e, "reminder")),
          };
        }),
      truncated: own(a, "truncated") === true,
    })),
    units: section(own(s, "units"), (u) => ({
      fabricated: int(own(u, "fabricated")),
      assembled: int(own(u, "assembled")),
      received: int(own(u, "received")),
      installed: int(own(u, "installed")),
    })),
    order: section(own(s, "order"), (o) => {
      const c = rec(own(o, "current"));
      return {
        attempts: int(own(o, "attempts")),
        replaced: int(own(o, "replaced")),
        current:
          c === null
            ? null
            : {
                disposition: pick(WORDS.disposition, own(c, "disposition")),
                batch: pick(WORDS.batch, own(c, "batch_label")),
                fabrication: pick(WORDS.job, own(c, "fabrication")),
                assembly: pick(WORDS.job, own(c, "assembly")),
                shipment: pick(WORDS.shipment, own(c, "shipment")),
                replaces: own(c, "replaces_earlier") === true,
                pkg: pick(WORDS.pkg, own(c, "package")),
                evidence: keyed(WORDS.evidenceKind, rec(own(c, "evidence")), (v) => pick(STATES_EVIDENCE, v)),
                age: days(int(own(c, "age_days"))),
                freshness: fresh(own(c, "freshness")),
              },
      };
    }),
    reconciliation: section(own(s, "reconciliation"), (r) => ({
      checks: keyed(WORDS.check, rec(own(r, "checks")), (v) => ({
        state: pick(STATES_CHECK, own(rec(v), "state")),
        reasons: list(own(rec(v), "reasons"))
          .slice(0, 3)
          .map((x) => pick(WORDS.reason, x)),
      })),
      counts: keyed(WORDS.count, rec(own(r, "counts")), int),
      age: days(int(own(r, "age_days"))),
      freshness: fresh(own(r, "freshness")),
    })),
    acceptance: section(own(s, "acceptance"), (a) => {
      const c = rec(own(a, "current"));
      return {
        other_attempts: int(own(a, "other_attempts")),
        current:
          c === null
            ? null
            : {
                registered: int(own(c, "registered")),
                assembled: int(own(c, "assembled")),
                bare: int(own(c, "bare")),
                reworked: int(own(c, "reworked")),
                assigned: keyed(WORDS.assigned, rec(own(c, "assigned")), int),
                checks: keyed(WORDS.unitCheck, rec(own(c, "checks")), (v) => keyed(WORDS.unitState, rec(v), int)),
                passing: int(own(c, "passing_units")),
                qualification: pick(STATES_QUAL, own(c, "qualification")),
                evidence_after: own(c, "evidence_after_acceptance") === true,
                age: days(int(own(c, "age_days"))),
                freshness: fresh(own(c, "freshness")),
              },
        readiness: keyed(WORDS.readiness, rec(own(a, "readiness")), (v) => pick(STATES_CHECK, v)),
      };
    }),
    conflicts: list(own(s, "conflicts"))
      .slice(0, 32)
      .map((c) => pick(WORDS.conflict, c)),
    issues: list(own(s, "issues"))
      .slice(0, 64)
      .map((i) => ({
        section: pick(WORDS.issueSection, own(rec(i), "section")),
        code: pick(WORDS.issueCode, own(rec(i), "code")),
        count: int(own(rec(i), "count")),
      })),
    runs,
    kept: obs.length,
  };
}

const STATES_GATE = {
  passed: 1,
  failed: 1,
  pending: 1,
  preliminary: 1,
  untested: 1,
  deferred: 1,
  unavailable: 1,
  unknown: 1,
};
const STATES_ACTION = { open: 1, resolved: 1 };
const STATES_DUE = { none: 1, scheduled: 1, today: 1, overdue: 1, unreadable: 1 };
const STATES_EVIDENCE = { held: 1, pending: 1, unavailable: 1, unknown: 1 };
const STATES_CHECK = { met: 1, open: 1 };
const STATES_QUAL = { accepted: 1, rejected: 1, "not-recorded": 1, unknown: 1 };

/** The page's view of the snapshot's `hardware` key, or null when the snapshot has none (AC-11). */
export function readHardware(snap: ConsoleState, fresh_: string): Hardware | null {
  const raw = rec((snap as unknown as Obj).hardware);
  if (raw === null) return null;
  const r = rec(own(raw, "read"));
  const at = instant(own(r, "at"));
  const read: Read =
    own(r, "state") === "ok"
      ? { state: "ok", at }
      : { state: "failed", at, reason: pick(WORDS.read, own(r, "reason")) };
  const ev = evidence(own(raw, "evidence"));
  let old: Old = null;
  if (ev !== null) {
    const snapMs = Date.parse(snap.generated_at);
    if (read.state === "failed") old = "failed";
    else if (ev.made_ms === null || Number.isNaN(snapMs)) old = "age";
    else if (ev.made_ms > snapMs) old = "future";
    else if (snapMs - ev.made_ms > FRESH_S * 1000) old = "age";
    else if (fresh_ !== "fresh") old = "stale-snapshot";
  }
  return { read, evidence: ev, old };
}
