import { describe, expect, it } from "vitest";
import { nameProblem, readCode } from "./reading";

describe("readCode", () => {
  it.each([
    ["7KQ2-M9XD", "7KQ2-M9XD"],
    ["7kq2 m9xd", "7KQ2-M9XD"],
    ["7kq2m9xd", "7KQ2-M9XD"],
    [" 7KQ2 - M9XD ", "7KQ2-M9XD"],
    ["OKQ2-M9XD", "0KQ2-M9XD"],
    ["IKQ2-M9XD", "1KQ2-M9XD"],
    ["lKQ2-M9XD", "1KQ2-M9XD"],
  ])("reads %s as %s", (typed, code) => {
    expect(readCode(typed)).toEqual({ ok: true, code });
  });
  it("refuses a symbol outside the alphabet", () => {
    expect(readCode("UKQ2-M9XD")).toEqual({
      ok: false,
      message: "The code is 8 letters and digits, as the panel shows it. U is not one of them.",
    });
  });
  it("counts the symbols left for 7 and 9", () => {
    expect(readCode("7KQ2 M9X")).toEqual({
      ok: false,
      message: "The code is 8 letters and digits, as the panel shows it. This one has 7.",
    });
    expect(readCode("7KQ2-M9XDA")).toMatchObject({ ok: false, message: expect.stringContaining("has 9") });
  });
});

describe("nameProblem", () => {
  it("accepts 1 and 32 bytes", () => {
    expect(nameProblem("a")).toBeNull();
    expect(nameProblem("a".repeat(32))).toBeNull();
    expect(nameProblem("kitchen panel")).toBeNull();
  });
  it("says which rule broke", () => {
    expect(nameProblem("")).toBe("Give the board a name.");
    expect(nameProblem("a".repeat(33))).toBe("The name is longer than 32 characters (33).");
    expect(nameProblem("café")).toContain("not é");
    expect(nameProblem("tab\there")).toContain("common punctuation");
    expect(nameProblem(" kitchen")).toBe("The name cannot start or end with a space.");
    expect(nameProblem("kitchen ")).toBe("The name cannot start or end with a space.");
  });
});
