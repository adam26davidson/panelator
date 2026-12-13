import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardEnvironment, type ZoneState } from "./boardEnvironment";

const JAN = Date.parse("2026-01-15T12:00:00Z");
const JUL = Date.parse("2026-07-15T12:00:00Z");
const SWITCH_BEFORE = Date.parse("2026-03-29T00:59:59.999Z");
const SWITCH_AT = Date.parse("2026-03-29T01:00:00Z");

// The browser's zone is America/New_York (spec 249 AC-6): west 300 minutes in winter, 240 in summer.
beforeEach(() => {
  vi.spyOn(Date.prototype, "getTimezoneOffset").mockImplementation(function (this: Date) {
    const m = this.getUTCMonth();
    return m >= 3 && m <= 9 ? 240 : 300;
  });
});
afterEach(() => vi.restoreAllMocks());

function read(state: ZoneState, ms: number) {
  const ref = { current: state };
  const t = boardEnvironment(ref, () => ms).time(1);
  return { unixMs: Number(t.unixMs), offsetS: t.offsetS };
}

describe("the editor's environment (spec 249 AC-1 to AC-4)", () => {
  it("reads Berlin's offset and the tick's time at each instant", () => {
    const z: ZoneState = { kind: "board", zone: "Europe/Berlin" };
    expect(read(z, JAN)).toEqual({ unixMs: JAN, offsetS: 3600 });
    expect(read(z, JUL)).toEqual({ unixMs: JUL, offsetS: 7200 });
    expect(read(z, SWITCH_BEFORE).offsetS).toBe(3600);
    expect(read(z, SWITCH_AT).offsetS).toBe(7200);
  });
  it("takes a changed zone on the next tick, with the same environment", () => {
    const ref: { current: ZoneState } = { current: { kind: "board", zone: "Europe/Berlin" } };
    const env = boardEnvironment(ref, () => JAN);
    expect(env.time(1).offsetS).toBe(3600);
    ref.current = { kind: "board", zone: "Asia/Tokyo" };
    expect(env.time(1).offsetS).toBe(32400);
  });
  it("uses the zone list's offset for a name the browser lacks, and 0 for an unknown one", () => {
    expect(read({ kind: "board", zone: "Nowhere/Atlantis", offsetS: 1234 }, JAN).offsetS).toBe(1234);
    expect(read({ kind: "unknown", zone: "Nowhere/Atlantis" }, JAN).offsetS).toBe(0);
  });
  it("uses the browser's offset after a failed read", () => {
    expect(read({ kind: "unread", browser: "America/New_York" }, JUL)).toEqual({ unixMs: JUL, offsetS: -14400 });
    expect(read({ kind: "unread", browser: "America/New_York" }, JAN).offsetS).toBe(-18000);
  });
});
