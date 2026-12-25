import { describe, expect, it } from "vitest";
import { validate } from "../../tools/scheduler/src/schema/validate.ts";
import {
  blockedEndedIdle,
  blockedFive,
  blockedNone,
  blockedThree,
  emptySnapshot,
  fixAfterRedVerify,
  hardwareFixtures,
  mergeAfterFix,
  noRunningStage,
  snapshot,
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
});

describe("hardware fixtures (spec 446 AC-16)", () => {
  it("are valid console-state documents", () => {
    for (const [name, s] of Object.entries(hardwareFixtures))
      expect(validate("console-state", s), name).toEqual({ ok: true });
    expect(Object.keys(hardwareFixtures)).toHaveLength(14);
  });
  it("have no hardware key in exactly one case, and the largest document at its bounds", () => {
    expect(
      Object.entries(hardwareFixtures)
        .filter(([, s]) => !("hardware" in s))
        .map(([n]) => n),
    ).toEqual(["noHardware"]);
    const ev = hardwareFixtures.largest?.hardware?.evidence;
    expect(ev?.observations).toHaveLength(16);
    expect(Buffer.byteLength(JSON.stringify(ev))).toBeLessThanOrEqual(16384 * 4);
  });
});
