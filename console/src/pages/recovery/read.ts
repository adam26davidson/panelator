// A defensive reader for the recovery console document (spec 476 AC-9, AC-10). The snapshot's `recovery` member is
// never trusted: a value of the wrong kind reads as `undefined` ("not recognised"), a null as `null`, and no text of
// the document reaches the page unless a table of words.ts holds it or it passes the instant and day forms.
import { isDay, isInstant } from "../../shared/lib/format.ts";
import { HEALTH_CODES } from "./words.ts";

export type Rec = Record<string, unknown>;
export const rec = (v: unknown): Rec => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : {});
export const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

/** A number, `null`, or `undefined` for anything else. */
export const num = (v: unknown): number | null | undefined =>
  v === null ? null : typeof v === "number" && Number.isSafeInteger(v) ? v : undefined;
export const time = (v: unknown): string | null | undefined => (v === null ? null : isInstant(v) ? v : undefined);
export const dayOf = (v: unknown): string | null | undefined => (v === null ? null : isDay(v) ? v : undefined);
export const flag = (v: unknown): boolean | null | undefined =>
  v === null ? null : typeof v === "boolean" ? v : undefined;
/** A string that is a key of the table, else `undefined`. */
export const word = (table: object, v: unknown): string | undefined =>
  typeof v === "string" && Object.hasOwn(table, v) ? v : undefined;

export interface Counted {
  code: string;
  count: number;
}
/** The entries of a counted list whose code is a member of the closed lists and whose count is a number. */
export function counted(v: unknown, vocab: ReadonlySet<string> = HEALTH_CODES): Counted[] {
  const out: Counted[] = [];
  for (const x of list(v, 8)) {
    const r = rec(x);
    const n = num(r.count);
    if (typeof r.code === "string" && vocab.has(r.code) && typeof n === "number") out.push({ code: r.code, count: n });
  }
  return out;
}

export type Section = { kind: "missing"; reason: string | undefined } | { kind: "ok"; d: Rec } | { kind: "bad" };
export function section(v: unknown): Section {
  const r = rec(v);
  if (r.available === false) return { kind: "missing", reason: typeof r.reason === "string" ? r.reason : undefined };
  if (r.available === true) return { kind: "ok", d: r };
  return { kind: "bad" };
}

type Case = "none" | "refused" | "expired" | "disabled" | "test" | "unknown" | "enabled";
export interface Reading {
  mode: Case;
  /** The document, or an empty record. */
  doc: Rec;
  /** `generated_at` of the document when it is an instant. */
  madeAt: string | null;
  /** The summary is dated more than 300 s after its snapshot: its age is unknown. */
  ahead: boolean;
  health: Section;
  /** An expired summary that was made from test data still carries the test notice. */
  testData: boolean;
}

/** AC-10, in order of precedence: no summary, refused, expired, disabled, test data, not known, enabled. */
export function readRecovery(recovery: unknown, snapshotAt: string, stale: boolean): Reading {
  const empty: Reading = {
    mode: "none",
    doc: {},
    madeAt: null,
    ahead: false,
    health: { kind: "bad" },
    testData: false,
  };
  if (recovery === undefined || recovery === null) return empty;
  const r = rec(recovery);
  const doc = rec(r.document);
  if (r.read !== "ok" || doc.schema !== "panelator-recovery-console") return { ...empty, mode: "refused" };
  const health = section(doc.health);
  const madeAt = isInstant(doc.generated_at) ? doc.generated_at : null;
  const freshUntil = isInstant(doc.fresh_until) ? doc.fresh_until : null;
  const snap = Date.parse(snapshotAt);
  const ahead = madeAt !== null && Date.parse(madeAt) - snap > 300_000;
  const expired = stale || madeAt === null || freshUntil === null || snap > Date.parse(freshUntil) || ahead;
  const activation = health.kind === "ok" ? health.d.activation : undefined;
  const testData = activation === "test";
  const base = { doc, madeAt, ahead, health, testData };
  if (expired) return { ...base, mode: "expired" };
  if (activation === "never-enabled") return { ...base, mode: "disabled" };
  if (testData) return { ...base, mode: "test" };
  if (health.kind !== "ok") return { ...base, mode: "unknown" };
  return { ...base, mode: "enabled" };
}
