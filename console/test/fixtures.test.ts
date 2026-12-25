import { describe, expect, it } from "vitest";
import { validate } from "../../tools/scheduler/src/schema/validate.ts";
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
