import { describe, expect, it } from "vitest";
import { zoneOptions } from "./search";

const z = (name: string, utc_offset_s = 0) => ({ name, utc_offset_s });
const LIST = [
  z("America/New_York", -18000),
  z("America/North_Dakota/New_Salem", -21600),
  z("Canada/Newfoundland", -12600),
  z("Europe/Berlin", 3600),
  z("UTC"),
];
const names = (text: string, browser?: ReturnType<typeof z>) =>
  zoneOptions(LIST, browser, text).map((o) => o.zone.name);

describe("zoneOptions", () => {
  it("keeps every zone for an empty text, in the list's order", () => {
    expect(names("")).toEqual(LIST.map((x) => x.name));
    expect(names("   ")).toHaveLength(LIST.length);
  });
  it("ignores case", () => expect(names("BERLIN")).toEqual(["Europe/Berlin"]));
  it("matches a space with _", () => expect(names("new york")).toEqual(["America/New_York"]));
  it("matches a space with /", () => expect(names("europe berlin")).toEqual(["Europe/Berlin"]));
  it("matches a typed / and _ too", () => {
    expect(names("europe/ber")).toEqual(["Europe/Berlin"]);
    expect(names("new_york")).toEqual(["America/New_York"]);
  });
  it("says nothing for no match", () => expect(names("zzz")).toEqual([]));
  it("puts the browser's zone first, marked and not repeated", () => {
    const options = zoneOptions(LIST, LIST[3], "");
    expect(options.map((o) => o.zone.name)).toEqual([
      "Europe/Berlin",
      "America/New_York",
      "America/North_Dakota/New_Salem",
      "Canada/Newfoundland",
      "UTC",
    ]);
    expect(options.map((o) => o.browser)).toEqual([true, false, false, false, false]);
  });
  it("keeps the browser's zone first only when it matches", () => {
    expect(zoneOptions(LIST, LIST[3], "new").map((o) => o.zone.name)).toEqual(LIST.slice(0, 3).map((x) => x.name));
    expect(zoneOptions(LIST, LIST[2], "new").map((o) => o.zone.name)[0]).toBe("Canada/Newfoundland");
  });
  it("adds nothing when the browser's zone is absent from the list", () => {
    expect(zoneOptions(LIST, undefined, "")).toHaveLength(LIST.length);
  });
});
