import { describe, expect, it } from "vitest";
import type { Placement } from "@/shared/api";
import { onHandle, topmostAt } from "./geometry";

const p = (id: string, x: number, z: number): Placement => ({
  id,
  widget: { namespace: "n", name: "w", version: "1" },
  x,
  y: 0,
  width: 10,
  height: 10,
  z,
  config: {},
});

describe("topmostAt", () => {
  it("picks the one drawn last at the point, equal z by array order", () => {
    const list = [p("a", 0, 1), p("b", 5, 1), p("c", 5, 0)];
    expect(topmostAt(list, 7, 3)?.id).toBe("b");
    expect(topmostAt(list, 2, 3)?.id).toBe("a");
    expect(topmostAt(list, 40, 3)).toBeUndefined();
  });
});
describe("onHandle", () => {
  it("is a 44px square centred on the bottom-right corner", () => {
    const placed = p("a", 0, 0);
    expect(onHandle(placed, 8, 80 + 20, 80 - 20, 44)).toBe(true);
    expect(onHandle(placed, 8, 80 + 23, 80, 44)).toBe(false);
  });
});
