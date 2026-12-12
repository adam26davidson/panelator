import { drawOrder } from "@/entities/screen";
import type { Placement } from "@/shared/api";

/** The topmost placement at an LED position in draw order (spec 230 AC-9), or undefined. */
export function topmostAt(placements: readonly Placement[], x: number, y: number): Placement | undefined {
  return drawOrder(placements)
    .reverse()
    .find((p) => x >= p.x && x < p.x + p.width && y >= p.y && y < p.y + p.height);
}

/** Whether a point in CSS pixels is within the 44 × 44 hit area centred on a placement's bottom-right corner. */
export function onHandle(p: Placement, scale: number, px: number, py: number, tap: number): boolean {
  const cx = (p.x + p.width) * scale;
  const cy = (p.y + p.height) * scale;
  return Math.abs(px - cx) <= tap / 2 && Math.abs(py - cy) <= tap / 2;
}
