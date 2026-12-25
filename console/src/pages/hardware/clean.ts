// Spec 446 AC-8: the snapshot's `hardware` is untrusted text from a hosted table. This module turns it into the model
// the page draws and nothing else: an enumeration value stays only when the label table holds it (otherwise "?", which
// the table does not hold, so it reads "Not recognised"), a number only when it is a non-negative integer, an
// instant or a day only when it is well formed. A key the schema does not name is never read, so no text of an
// unlisted string, an extra key or a damaged value reaches the page, and nothing here throws.
import { ageOf, dayText, instantText } from "../../shared/lib/format.ts";
import { DUE, STATE, WORDS } from "./labels.ts";

const HARDWARE_EVIDENCE_FRESH_S = 1800;
const BAD = "?";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
const has = (t: object, k: unknown): k is string => typeof k === "string" && Object.hasOwn(t, k);
const pick = (t: object, v: unknown): string => (has(t, v) ? v : BAD);
const pickState = (v: unknown): string => pick(STATE, v);
const bool = (v: unknown): boolean => v === true;
const tri = (v: unknown): string => (v === true ? "true" : v === false ? "false" : v === "unknown" ? "unknown" : BAD);

/** null is "not recorded"; undefined is "not recognised". */
export type N = number | null | undefined;
const num = (v: unknown): N =>
  v === null ? null : typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 2147483647 ? v : undefined;
const cnt = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 2147483647 ? v : undefined;

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const instantMs = (v: unknown): number | null =>
  typeof v === "string" && INSTANT.test(v) && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : null;
/** An instant as text; null when absent or not a well-formed instant. */
const inst = (v: unknown): string | null => (instantMs(v) === null ? null : instantText(v as string));
const day = (v: unknown): string | null | undefined =>
  v === null ? null : typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(v)) ? dayText(v) : undefined;
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

interface Unavailable {
  status: "unavailable";
  reason: string;
}
type Sect<T> = ({ status: "available" } & T) | Unavailable;

function sect<T>(raw: unknown, parse: (o: Obj) => T): Sect<T> {
  if (!isObj(raw)) return { status: "unavailable", reason: BAD };
  const s = own(raw, "status");
  if (s === "available") return { status: "available", ...parse(raw) };
  if (s === "unavailable") return { status: "unavailable", reason: pick(WORDS.unavailable, own(raw, "reason")) };
  return { status: "unavailable", reason: BAD };
}

const keysOf = (t: object) => Object.keys(t);
const record = <T>(raw: unknown, keys: string[], f: (v: unknown) => T): Record<string, T> => {
  const o = isObj(raw) ? raw : {};
  return Object.fromEntries(keys.map((k) => [k, f(own(o, k))]));
};

interface Wiring {
  source: string;
  reported_on: string | null | undefined;
  age: string | null | undefined;
  freshness: string;
  devkit: string;
  connection: string;
  carrier: string;
  panel: string;
  optical: string;
}
interface Host {
  serial: string;
  freshness: string;
  latest: { at: string | null; serial: string; age: string | null } | null;
  last_candidate: { at: string | null; age: string | null } | null;
  rejected: number | undefined;
  other_host: number | undefined;
}
interface Proto {
  revision: string | null;
  stage: string;
  checked_on: string | null | undefined;
  age: string | null | undefined;
  freshness: string;
  user_soldering: string;
  placements: N;
  omissions: N;
  gates: Record<string, string>;
}
export interface Act {
  category: string;
  owner: string;
  state: string;
  due: string;
  overdue_days: N;
  attempt: string;
  reminder: string;
}
interface Actions {
  entries: Act[];
  truncated: boolean;
}
interface Units {
  fabricated: N;
  assembled: N;
  received: N;
  installed: N;
}
interface Current {
  disposition: string;
  batch_label: string;
  fabrication: string;
  assembly: string;
  shipment: string;
  replaces_earlier: boolean;
  package: string;
  evidence: Record<string, string>;
  age: string | null | undefined;
  freshness: string;
}
interface Order {
  attempts: number | undefined;
  replaced: number | undefined;
  current: Current | null;
}
interface Recon {
  checks: Record<string, { state: string; reasons: string[] }>;
  counts: Record<string, N>;
  age: string | null | undefined;
  freshness: string;
}
interface Accept {
  other_attempts: number | undefined;
  current: null | {
    registered: number | undefined;
    assembled: number | undefined;
    bare: number | undefined;
    reworked: number | undefined;
    assigned: Record<string, number | undefined>;
    checks: Record<string, (number | undefined)[]>;
    passing_units: number | undefined;
    qualification: string;
    evidence_after_acceptance: boolean;
    age: string | null | undefined;
    freshness: string;
  };
  readiness: Record<string, string>;
}
interface Run {
  serial: string;
  from: string;
  to: string;
  count: number;
}
type OldKind = false | "failed" | "age" | "future" | "stale-snapshot";
export interface Evidence {
  made: string;
  reported_wiring: Sect<Wiring>;
  host_observation: Sect<Host>;
  prototype: Sect<Proto>;
  actions: Sect<Actions>;
  units: Sect<Units>;
  order: Sect<Order>;
  reconciliation: Sect<Recon>;
  acceptance: Sect<Accept>;
  conflicts: string[];
  issues: { section: string; code: string; count: number | undefined }[];
  runs: Run[];
  kept: number;
}
type Read = { state: "ok"; at: string } | { state: "failed"; at: string; reason: string };
export interface Hardware {
  read: Read;
  evidence: Evidence | null;
  old: OldKind;
}

const ageD = (v: unknown): string | null | undefined => {
  const n = num(v);
  return n === null || n === undefined ? n : `${n} ${n === 1 ? "day" : "days"} old`;
};
const ageS = (v: unknown): string | null => {
  const n = cnt(v);
  return n === undefined ? null : ageOf(n);
};

function parseSummary(raw: Obj, observations: unknown): Evidence {
  const made = inst(own(raw, "generated_at")) ?? "an unrecorded time";
  const gates = keysOf(WORDS.gate);
  const kinds = keysOf(WORDS.evidenceKind);
  const checks = keysOf(WORDS.check);
  const counts = keysOf(WORDS.count);
  const unitChecks = keysOf(WORDS.unitCheck);
  const unitStates = keysOf(WORDS.unitState);
  const places = keysOf(WORDS.assigned);
  const readiness = keysOf(WORDS.readiness);
  const obs = arr(observations, 16)
    .map((o) =>
      isObj(o)
        ? {
            ms: instantMs(own(o, "observed_at")),
            at: inst(own(o, "observed_at")),
            serial: pick(STATE, own(o, "serial")),
          }
        : null,
    )
    .filter((o): o is { ms: number; at: string; serial: string } => o !== null && o.ms !== null && o.at !== null)
    .sort((a, b) => b.ms - a.ms);
  const runs: Run[] = [];
  for (const o of obs) {
    const last = runs.at(-1);
    if (last && last.serial === o.serial) {
      last.from = o.at;
      last.count += 1;
    } else runs.push({ serial: o.serial, from: o.at, to: o.at, count: 1 });
  }
  return {
    made,
    reported_wiring: sect(own(raw, "reported_wiring"), (o) => ({
      source: pick(WORDS.source, own(o, "source")),
      reported_on: day(own(o, "reported_on")),
      age: ageD(own(o, "age_days")),
      freshness: pickState(own(o, "freshness")),
      devkit: pick(WORDS.devkit, own(o, "devkit")),
      connection: pick(WORDS.connection, own(o, "connection")),
      carrier: tri(own(o, "carrier_attached")),
      panel: tri(own(o, "panel_attached")),
      optical: pick(WORDS.optical, own(o, "optical_checks")),
    })),
    host_observation: sect(own(raw, "host_observation"), (o) => {
      const l = own(o, "latest");
      const c = own(o, "last_candidate");
      return {
        serial: pickState(own(o, "serial")),
        freshness: pickState(own(o, "freshness")),
        latest: isObj(l)
          ? { at: inst(own(l, "observed_at")), serial: pickState(own(l, "serial")), age: ageS(own(l, "age_s")) }
          : null,
        last_candidate: isObj(c) ? { at: inst(own(c, "observed_at")), age: ageS(own(c, "age_s")) } : null,
        rejected: cnt(own(o, "rejected")),
        other_host: cnt(own(o, "other_host")),
      };
    }),
    prototype: sect(own(raw, "prototype"), (o) => {
      const r = own(o, "requirements");
      const ro = isObj(r) ? r : {};
      const rev = own(o, "revision");
      return {
        revision: typeof rev === "string" && /^[A-Z][0-9]{1,2}$/.test(rev) ? rev : null,
        stage: pick(WORDS.stage, own(o, "stage")),
        checked_on: day(own(o, "checked_on")),
        age: ageD(own(o, "age_days")),
        freshness: pickState(own(o, "freshness")),
        user_soldering: tri(own(ro, "user_soldering")),
        placements: num(own(ro, "placements_per_board")),
        omissions: num(own(ro, "permitted_omissions")),
        gates: record(own(o, "gates"), gates, pickState),
      };
    }),
    actions: sect(own(raw, "actions"), (o) => ({
      entries: arr(own(o, "entries"), 16).map((x) => {
        const a = isObj(x) ? x : {};
        return {
          category: pick(WORDS.category, own(a, "category")),
          owner: pick(WORDS.owner, own(a, "owner")),
          state: pick({ open: 1, resolved: 1 }, own(a, "state")),
          due: pick(DUE, own(a, "due")),
          overdue_days: num(own(a, "overdue_days")),
          attempt: pick(WORDS.attempt, own(a, "attempt")),
          reminder: pick(WORDS.reminder, own(a, "reminder")),
        };
      }),
      truncated: bool(own(o, "truncated")),
    })),
    units: sect(own(raw, "units"), (o) => ({
      fabricated: num(own(o, "fabricated")),
      assembled: num(own(o, "assembled")),
      received: num(own(o, "received")),
      installed: num(own(o, "installed")),
    })),
    order: sect(own(raw, "order"), (o) => {
      const c = own(o, "current");
      return {
        attempts: cnt(own(o, "attempts")),
        replaced: cnt(own(o, "replaced")),
        current: isObj(c)
          ? {
              disposition: pick(WORDS.disposition, own(c, "disposition")),
              batch_label: pick(WORDS.batch, own(c, "batch_label")),
              fabrication: pick(WORDS.job, own(c, "fabrication")),
              assembly: pick(WORDS.job, own(c, "assembly")),
              shipment: pick(WORDS.shipment, own(c, "shipment")),
              replaces_earlier: bool(own(c, "replaces_earlier")),
              package: pick(WORDS.pkg, own(c, "package")),
              evidence: record(own(c, "evidence"), kinds, pickState),
              age: ageD(own(c, "age_days")),
              freshness: pickState(own(c, "freshness")),
            }
          : null,
      };
    }),
    reconciliation: sect(own(raw, "reconciliation"), (o) => ({
      checks: record(own(o, "checks"), checks, (v) => {
        const c = isObj(v) ? v : {};
        return {
          state: pickState(own(c, "state")),
          reasons: arr(own(c, "reasons"), 3).map((r) => pick(WORDS.reason, r)),
        };
      }),
      counts: record(own(o, "counts"), counts, num),
      age: ageD(own(o, "age_days")),
      freshness: pickState(own(o, "freshness")),
    })),
    acceptance: sect(own(raw, "acceptance"), (o) => {
      const c = own(o, "current");
      return {
        other_attempts: cnt(own(o, "other_attempts")),
        current: isObj(c)
          ? {
              registered: cnt(own(c, "registered")),
              assembled: cnt(own(c, "assembled")),
              bare: cnt(own(c, "bare")),
              reworked: cnt(own(c, "reworked")),
              assigned: record(own(c, "assigned"), places, cnt),
              checks: record(own(c, "checks"), unitChecks, (v) =>
                unitStates.map((s) => cnt(isObj(v) ? own(v, s) : undefined)),
              ),
              passing_units: cnt(own(c, "passing_units")),
              qualification: pickState(own(c, "qualification")),
              evidence_after_acceptance: bool(own(c, "evidence_after_acceptance")),
              age: ageD(own(c, "age_days")),
              freshness: pickState(own(c, "freshness")),
            }
          : null,
        readiness: record(own(o, "readiness"), readiness, pickState),
      };
    }),
    conflicts: arr(own(raw, "conflicts"), 32).map((c) => pick(WORDS.conflict, c)),
    issues: arr(own(raw, "issues"), 64).map((i) => {
      const x = isObj(i) ? i : {};
      return {
        section: pick(WORDS.issueSection, own(x, "section")),
        code: pick(WORDS.issueCode, own(x, "code")),
        count: cnt(own(x, "count")),
      };
    }),
    runs,
    kept: obs.length,
  };
}

/**
 * The page's model of the snapshot's `hardware`, or undefined when the snapshot has none (or it is not an object).
 * `fresh` is the console's own freshness (spec 051 AC-14): a stale or unreachable console makes the evidence old.
 */
export function cleanHardware(raw: unknown, snapshotAt: string, fresh: string): Hardware | undefined {
  if (!isObj(raw)) return undefined;
  const r = isObj(own(raw, "read")) ? (own(raw, "read") as Obj) : {};
  const at = inst(own(r, "at")) ?? "an unrecorded time";
  const read: Read =
    own(r, "state") === "ok"
      ? { state: "ok", at }
      : { state: "failed", at, reason: pick(WORDS.read, own(r, "reason")) };
  const e = own(raw, "evidence");
  const doc = isObj(e) ? e : null;
  const sm = doc ? own(doc, "summary") : undefined;
  const summary = doc && isObj(sm) ? sm : null;
  const evidence = doc && summary ? parseSummary(summary, own(doc, "observations")) : null;
  let old: OldKind = false;
  if (evidence && summary) {
    const made = instantMs(own(summary, "generated_at"));
    const snap = Date.parse(snapshotAt);
    if (read.state === "failed") old = "failed";
    else if (made === null || Number.isNaN(snap) || made > snap) old = made === null ? "age" : "future";
    else if (snap - made > HARDWARE_EVIDENCE_FRESH_S * 1000) old = "age";
    else if (fresh === "stale" || fresh === "offline") old = "stale-snapshot";
  }
  return { read, evidence, old };
}
