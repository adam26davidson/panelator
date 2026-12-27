import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validate } from "../../tools/scheduler/src/schema/validate.ts";
import { CONFLICT_SECTION, DUE, STATE, WORDS } from "../src/pages/hardware/words.tsx";
import { TABLES } from "../src/pages/recovery/words.ts";
import {
  blockedEndedIdle,
  blockedFive,
  blockedNone,
  blockedThree,
  emptySnapshot,
  fixAfterRedVerify,
  hwAccepted,
  hwAmbiguous,
  hwBoardAbsent,
  hwConflicting,
  hwDamaged,
  hwLargest,
  hwMalformedRegister,
  hwMissingRegister,
  hwNoHardware,
  hwNoRegister,
  hwNotRigHost,
  hwReaderFailed,
  hwReaderFailedNothing,
  hwReplacement,
  hwUsbOnly,
  mergeAfterFix,
  noRunningStage,
  rcDisabled,
  rcExpired,
  rcFuturePrices,
  rcHostWasOff,
  rcLargest,
  rcMixed,
  rcNone,
  rcOffline,
  rcOverCap,
  rcRefused,
  rcShrinking,
  rcSynthetic,
  rcUnavailable,
  rcVerified,
  snapshot,
  waitingAndBlockedFive,
  waitingEndedIdle,
  waitingFive,
  waitingLongBlocked,
  waitingNone,
  waitingThree,
} from "./fixtures.ts";

// The app's types follow schemas/scheduler/console-state.json; the fixtures every screen test renders must satisfy it.
describe("fixture snapshots", () => {
  it("are valid console-state documents", () => {
    expect(validate("console-state", snapshot)).toEqual({ ok: true });
    expect(validate("console-state", emptySnapshot)).toEqual({ ok: true });
    for (const s of [fixAfterRedVerify, mergeAfterFix, noRunningStage])
      expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("with blocked PRs are valid console-state documents (spec 314)", () => {
    for (const s of [blockedThree, blockedFive, blockedEndedIdle, blockedNone])
      expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("with waiting chains are valid console-state documents (spec 538)", () => {
    for (const s of [
      waitingThree,
      waitingFive,
      waitingEndedIdle,
      waitingLongBlocked,
      waitingAndBlockedFive,
      waitingNone,
    ])
      expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("every hardware evidence case is a valid console-state document (spec 446 AC-16)", () => {
    for (const s of [
      hwUsbOnly,
      hwBoardAbsent,
      hwAmbiguous,
      hwNotRigHost,
      hwReaderFailed,
      hwReaderFailedNothing,
      hwConflicting,
      hwReplacement,
      hwNoRegister,
      hwMissingRegister,
      hwMalformedRegister,
      hwNoHardware,
      hwLargest,
      hwAccepted,
    ])
      expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("the damaged snapshot is not valid, so no scheduler would push it", () => {
    expect(validate("console-state", hwDamaged).ok).toBe(false);
  });
});

// Spec 446 AC-4, AC-8: a change to the evidence schema fails here until the screen's label table follows.
describe("the label table of the Hardware screen holds every member of the evidence schema (spec 446 AC-4, AC-8)", () => {
  type Node = {
    enum?: string[];
    properties?: Record<string, Node>;
    items?: Node;
    oneOf?: Node[];
    $defs?: Record<string, Node>;
  };
  const schema = JSON.parse(
    readFileSync(new URL("../../schemas/scheduler/hardware-console-evidence.json", import.meta.url), "utf8"),
  ) as Node;
  const def = (name: string): Node => (schema.$defs as Record<string, Node>)[name] as Node;
  const prop = (n: Node, k: string): Node => (n.properties as Record<string, Node>)[k] as Node;
  const cur = (n: Node): Node => (n.oneOf as Node[])[0] as Node;
  const members = (n: Node): string[] => n.enum ?? [];
  const keysOf = (n: Node): string[] => Object.keys(n.properties ?? {});
  const has = (table: Record<string, unknown>, list: string[]) => {
    expect(list.length).toBeGreaterThan(0);
    expect(list.filter((m) => !(m in table))).toEqual([]);
  };
  const wiring = def("reported_wiring");
  const host = def("host_observation");
  const proto = def("prototype");
  const order = cur(prop(def("order"), "current"));
  const checks = prop(def("reconciliation"), "checks");
  const acc = cur(prop(def("acceptance"), "current"));
  const entry = prop(def("actions"), "entries").items as Node;
  const rootProps = schema as Node;

  it("has an entry for each enumeration", () => {
    has(WORDS.serial, members(prop(host, "serial")));
    has(WORDS.serial, members(prop(cur(prop(host, "latest")), "serial")));
    has(WORDS.serial, members(prop(prop(rootProps, "observations").items as Node, "serial")));
    has(WORDS.unavailable, members(prop(def("unavailable"), "reason")));
    has(WORDS.source, members(prop(wiring, "source")));
    has(WORDS.devkit, members(prop(wiring, "devkit")));
    has(WORDS.connection, members(prop(wiring, "connection")));
    has(WORDS.optical, members(prop(wiring, "optical_checks")));
    for (const n of [wiring, host, proto, order, def("reconciliation"), acc]) has(STATE, members(prop(n, "freshness")));
    has(WORDS.stage, members(prop(proto, "stage")));
    has(WORDS.category, members(prop(entry, "category")));
    has(WORDS.owner, members(prop(entry, "owner")));
    has(STATE, members(prop(entry, "state")));
    has(DUE, members(prop(entry, "due")));
    has(WORDS.attempt, members(prop(entry, "attempt")));
    has(WORDS.reminder, members(prop(entry, "reminder")));
    has(WORDS.disposition, members(prop(order, "disposition")));
    has(WORDS.batch, members(prop(order, "batch_label")));
    has(WORDS.job, members(prop(order, "fabrication")));
    has(WORDS.job, members(prop(order, "assembly")));
    has(WORDS.shipment, members(prop(order, "shipment")));
    has(WORDS.pkg, members(prop(order, "package")));
    has(STATE, members(prop(acc, "qualification")));
    has(WORDS.issueSection, members(prop(def("issue"), "section")));
    has(WORDS.issueCode, members(prop(def("issue"), "code")));
  });

  it("has an entry for each member of each keyed record and each state", () => {
    const gates = prop(proto, "gates");
    has(WORDS.gate, keysOf(gates));
    for (const g of keysOf(gates)) has(STATE, members(prop(gates, g)));
    const ev = prop(order, "evidence");
    has(WORDS.evidenceKind, keysOf(ev));
    for (const k of keysOf(ev)) has(STATE, members(prop(ev, k)));
    has(WORDS.check, keysOf(checks));
    for (const c of keysOf(checks)) {
      has(STATE, members(prop(prop(checks, c), "state")));
      has(WORDS.reason, members(prop(prop(checks, c), "reasons").items as Node));
    }
    has(WORDS.count, keysOf(prop(def("reconciliation"), "counts")));
    has(WORDS.assigned, keysOf(prop(acc, "assigned")));
    const uc = prop(acc, "checks");
    has(WORDS.unitCheck, keysOf(uc));
    for (const c of keysOf(uc)) has(WORDS.unitState, keysOf(prop(uc, c)));
    const rd = prop(def("acceptance"), "readiness");
    has(WORDS.readiness, keysOf(rd));
    for (const g of keysOf(rd)) has(STATE, members(prop(rd, g)));
  });

  it("has an entry for each conflict, and the section it is listed in", () => {
    const sum = prop(prop(rootProps, "summary"), "conflicts");
    const list = members(sum.items as Node);
    has(WORDS.conflict, list);
    has(CONFLICT_SECTION, list);
  });
});

describe("the Recovery fixtures (spec 476 AC-19)", () => {
  it("every case is a valid console-state document, which holds its recovery to the schema of AC-4", () => {
    for (const s of [
      rcDisabled,
      rcSynthetic,
      rcHostWasOff,
      rcMixed,
      rcOverCap,
      rcUnavailable,
      rcShrinking,
      rcFuturePrices,
      rcLargest,
      rcVerified,
      rcNone,
      rcRefused,
      rcExpired,
      rcOffline,
    ])
      expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("a document the schema refuses makes the snapshot invalid", () => {
    const bad = {
      ...rcMixed,
      recovery: { read: "ok", document: { ...(rcMixed.recovery?.document as object), extra: 1 } },
    };
    expect(validate("console-state", bad).ok).toBe(false);
  });
});

// Spec 476 AC-9: a change to the document's schema fails here until the screen's label tables follow.
describe("the label tables of the Recovery screen hold every enumeration of the document's schema (spec 476 AC-9)", () => {
  type Node = {
    enum?: string[];
    properties?: Record<string, Node>;
    items?: Node;
    oneOf?: Node[];
    $defs?: Record<string, Node>;
    type?: string;
  };
  const schema = JSON.parse(
    readFileSync(new URL("../../schemas/scheduler/recovery-console.json", import.meta.url), "utf8"),
  ) as Node;
  const enums: string[][] = [];
  const keySets: string[][] = [];
  const walk = (n: Node): void => {
    if (n.enum) enums.push(n.enum);
    const props = Object.entries(n.properties ?? {});
    if (props.length > 1 && props.every(([, p]) => p.type === "integer")) keySets.push(props.map(([k]) => k));
    for (const [, p] of props) walk(p);
    if (n.items) walk(n.items);
    for (const o of n.oneOf ?? []) walk(o);
    for (const d of Object.values(n.$defs ?? {})) walk(d);
  };
  walk(schema);
  const covered = (list: string[]): boolean =>
    Object.values(TABLES).some((t) => list.every((m) => Object.hasOwn(t, m)));
  it("has a table with an entry for each member of each enumeration", () => {
    expect(enums.length).toBeGreaterThan(15);
    expect(enums.filter((e) => !covered(e))).toEqual([]);
  });
  it("has a table with an entry for each key of each record of counts", () => {
    expect(keySets.length).toBeGreaterThan(3);
    expect(
      keySets.filter(
        (k) => !covered(k) && !k.includes("datasets") && !k.includes("low_cents") && !k.includes("by_priority"),
      ),
    ).toEqual([]);
  });
});
