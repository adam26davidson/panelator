import { describe, expect, it } from "vitest";
import clock from "../../../../../widgets/clock/manifest.json";
import { checkConfig, checkValue, kindOf, rootProperties, type Schema } from "./checks";

const clockSchema = clock.config_schema as Schema;

describe("kindOf", () => {
  it("maps each supported shape and refuses the others", () => {
    expect(kindOf({ type: "string", enum: ["a"] })).toBe("enum");
    expect(kindOf({ type: "boolean" })).toBe("boolean");
    expect(kindOf({ type: "integer" })).toBe("integer");
    expect(kindOf({ type: "number" })).toBe("number");
    expect(kindOf({ type: "string" })).toBe("string");
    for (const bad of [
      { type: "object" },
      { type: "array" },
      { anyOf: [] },
      { $ref: "#/x" },
      { type: "string", format: "date" },
      { enum: [1, 2] },
    ])
      expect(kindOf(bad)).toBeNull();
  });
});

describe("checkValue", () => {
  it("honours minimum, maximum and the exclusive bounds, and whole numbers for integers", () => {
    const p = { type: "integer", minimum: 1, maximum: 5 };
    expect(checkValue(p, 0)).toBe("Must be at least 1.");
    expect(checkValue(p, 6)).toBe("Must be at most 5.");
    expect(checkValue(p, 2.5)).toBe("Must be a whole number.");
    expect(checkValue(p, 3)).toBeNull();
    expect(checkValue({ type: "number", exclusiveMinimum: 0 }, 0)).toBe("Must be greater than 0.");
    expect(checkValue({ type: "number", exclusiveMaximum: 1 }, 1)).toBe("Must be less than 1.");
    expect(checkValue({ type: "number" }, 0.5)).toBeNull();
  });
  it("honours minLength, maxLength and pattern", () => {
    const p = { type: "string", minLength: 2, maxLength: 4, pattern: "^[a-z]+$" };
    expect(checkValue(p, "a")).toBe("Must be at least 2 characters.");
    expect(checkValue(p, "abcde")).toBe("At most 4 characters.");
    expect(checkValue(p, "ab1")).toBe("Must match ^[a-z]+$.");
    expect(checkValue(p, "abc")).toBeNull();
  });
  it("checks enum membership and booleans", () => {
    expect(checkValue({ type: "string", enum: ["a", "b"] }, "c")).toBe("Must be one of: a, b.");
    expect(checkValue({ type: "boolean" }, "yes")).toBe("Must be true or false.");
  });
});

describe("checkConfig", () => {
  it("accepts the clock's configs and names a failed property", () => {
    expect(rootProperties(clockSchema)?.map(([k]) => k)).toEqual([
      "hour_format",
      "show_seconds",
      "show_date",
      "date_format",
      "timezone",
    ]);
    expect(checkConfig(clockSchema, { hour_format: "12h", show_seconds: false, extra: 1 })).toEqual([]);
    expect(checkConfig(clockSchema, { hour_format: "13h", show_date: "x" })).toEqual([
      { key: "hour_format", message: "Must be one of: 24h, 12h." },
      { key: "show_date", message: "Must be true or false." },
    ]);
  });
});

describe("the pickers (spec 379 AC-8, AC-13)", () => {
  it("gives a kind to each picker row of the table and refuses the others", () => {
    expect(kindOf({ type: "object", "x-picker": "image-asset" })).toBe("image-asset");
    expect(kindOf({ type: "integer", "x-picker": "font" })).toBe("font");
    expect(kindOf({ type: "integer", "x-picker": "font", enum: [1, 2] })).toBe("font");
    expect(kindOf({ type: "string", "x-picker": "color" })).toBe("color");
    for (const bad of [
      { type: "object", "x-picker": "transit-stop" },
      { type: "object", "x-picker": "calendar-source" },
      { type: "string", "x-picker": "image-asset" },
      { type: "string", "x-picker": "font" },
      { type: "integer", "x-picker": "color" },
      { type: "string", "x-picker": "color", format: "color" },
      { type: "integer", "x-picker": "font", anyOf: [] },
    ])
      expect(kindOf(bad)).toBeNull();
  });
  const UUID = "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31";
  it("checks an image value: an object, a lower-case hyphenated uuid, a known fit", () => {
    const p = { type: "object", "x-picker": "image-asset" };
    expect(checkValue(p, { asset: UUID })).toBeNull();
    expect(checkValue(p, { asset: UUID, fit: "cover" })).toBeNull();
    expect(checkValue(p, "x")).not.toBeNull();
    expect(checkValue(p, { asset: UUID.toUpperCase() })).not.toBeNull();
    expect(checkValue(p, { asset: UUID.replaceAll("-", "") })).not.toBeNull();
    expect(checkValue(p, { asset: UUID, fit: "zoom" })).not.toBeNull();
  });
  it("checks a font as an integer and a colour as #rrggbb in lower case", () => {
    expect(checkValue({ type: "integer", "x-picker": "font" }, 3)).toBeNull();
    expect(checkValue({ type: "integer", "x-picker": "font" }, 3.5)).not.toBeNull();
    expect(checkValue({ type: "integer", "x-picker": "font" }, "3")).not.toBeNull();
    const c = { type: "string", "x-picker": "color" };
    expect(checkValue(c, "#ff8000")).toBeNull();
    for (const bad of ["#FF8000", "ff8000", "#ff80", "#ff80000", 5]) expect(checkValue(c, bad)).not.toBeNull();
  });
  it("lists a failed picker property in checkConfig", () => {
    const schema = { type: "object", properties: { c: { type: "string", "x-picker": "color" } } };
    expect(checkConfig(schema, { c: "red" })).toEqual([{ key: "c", message: expect.any(String) }]);
  });
});
