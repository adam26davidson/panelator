import { afterEach, describe, expect, it, vi } from "vitest";
import { browserZoneIn, formatOffset, localTime, msToNextMinute } from "./zones";

afterEach(() => vi.restoreAllMocks());

describe("formatOffset", () => {
  it.each([
    [0, "UTC"],
    [3600, "UTC+01:00"],
    [19800, "UTC+05:30"],
    [-10800, "UTC−03:00"],
    [20700, "UTC+05:45"],
    [-34200, "UTC−09:30"],
  ])("%i is %s", (seconds, text) => expect(formatOffset(seconds)).toBe(text));
});

describe("localTime", () => {
  const noon = Date.UTC(2026, 11, 13, 13, 5, 0);
  it("writes a positive, a negative and a half-hour offset", () => {
    expect(localTime(noon, 3600)).toBe("14:05, Sun 13 Dec");
    expect(localTime(noon, -18000)).toBe("08:05, Sun 13 Dec");
    expect(localTime(noon, 19800)).toBe("18:35, Sun 13 Dec");
  });
  it("crosses midnight and a month's end", () => {
    expect(localTime(Date.UTC(2026, 11, 31, 23, 30), 3600)).toBe("00:30, Fri 1 Jan");
    expect(localTime(Date.UTC(2026, 11, 1, 0, 10), -3600)).toBe("23:10, Mon 30 Nov");
  });
});

describe("browserZoneIn", () => {
  const zones = [
    { name: "Europe/Berlin", utc_offset_s: 3600 },
    { name: "UTC", utc_offset_s: 0 },
  ];
  const set = (timeZone: string) =>
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone } as never);
  it("is the zone of the list with the browser's name, compared exactly", () => {
    set("Europe/Berlin");
    expect(browserZoneIn(zones)).toEqual(zones[0]);
    set("europe/berlin");
    expect(browserZoneIn(zones)).toBeUndefined();
    set("Asia/Calcutta");
    expect(browserZoneIn(zones)).toBeUndefined();
  });
});

describe("msToNextMinute", () => {
  it("counts to the next whole minute", () => {
    expect(msToNextMinute(Date.UTC(2026, 0, 1, 0, 0, 30, 500))).toBe(29_500);
    expect(msToNextMinute(Date.UTC(2026, 0, 1, 0, 0, 0))).toBe(60_000);
  });
});
