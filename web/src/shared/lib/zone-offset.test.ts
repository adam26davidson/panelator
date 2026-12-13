import { describe, expect, it } from "vitest";
import { zoneOffsetSeconds } from "./zone-offset";

const at = (iso: string) => Date.parse(iso);

describe("the offset of a zone at a time (spec 249 AC-6)", () => {
  it("gives UTC 0", () => expect(zoneOffsetSeconds("UTC", at("2026-01-15T12:00:00Z"))).toBe(0));
  it("follows Berlin's summer time", () => {
    expect(zoneOffsetSeconds("Europe/Berlin", at("2026-01-15T12:00:00Z"))).toBe(3600);
    expect(zoneOffsetSeconds("Europe/Berlin", at("2026-07-15T12:00:00Z"))).toBe(7200);
    expect(zoneOffsetSeconds("Europe/Berlin", at("2026-03-29T00:59:59.999Z"))).toBe(3600);
    expect(zoneOffsetSeconds("Europe/Berlin", at("2026-03-29T01:00:00Z"))).toBe(7200);
  });
  it("gives New York its two offsets", () => {
    expect(zoneOffsetSeconds("America/New_York", at("2026-01-15T12:00:00Z"))).toBe(-18000);
    expect(zoneOffsetSeconds("America/New_York", at("2026-07-15T12:00:00Z"))).toBe(-14400);
  });
  it("handles half-hour zones", () => {
    expect(zoneOffsetSeconds("Asia/Kolkata", at("2026-01-15T12:00:00Z"))).toBe(19800);
    expect(zoneOffsetSeconds("Australia/Adelaide", at("2026-01-15T12:00:00Z"))).toBe(37800);
  });
  it("gives unknown for a name Intl refuses", () => {
    expect(zoneOffsetSeconds("Nowhere/Atlantis", at("2026-01-15T12:00:00Z"))).toBeNull();
  });
});
