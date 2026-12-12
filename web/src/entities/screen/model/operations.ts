import type { Placement, ScreenConfig, SizeConstraints, WidgetManifest, WidgetRef } from "@/shared/api";

/** The most placements a screen holds (spec 227). */
export const MAX_PLACEMENTS = 16;
const ID_PREFIX_MAX = 24;

type Size = { width: number; height: number };

/** Draw order (spec 210): ascending `z`, equal `z` in array order. Back first. */
export function drawOrder(placements: readonly Placement[]): Placement[] {
  return placements
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.z - b.p.z || a.i - b.i)
    .map((e) => e.p);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

function replace(config: ScreenConfig, id: string, change: (p: Placement) => Placement): ScreenConfig {
  return { ...config, placements: config.placements.map((p) => (p.id === id ? change(p) : p)) };
}

/** Why `manifest` cannot be added now (16 placements, or its minimum does not fit the panel), or null. */
export function addBlockedReason(config: ScreenConfig, manifest: WidgetManifest): string | null {
  const { min } = manifest.size;
  const { panel } = config;
  if (config.placements.length >= MAX_PLACEMENTS) return "This screen holds 16 widgets, the most a board shows.";
  if (min.width > panel.width || min.height > panel.height)
    return `Needs at least ${min.width} × ${min.height} LEDs; this panel is ${panel.width} × ${panel.height}.`;
  return null;
}

function newId(config: ScreenConfig, name: string): string {
  const stem = name.slice(0, ID_PREFIX_MAX);
  const taken = new Set(config.placements.map((p) => p.id));
  let n = 1;
  while (taken.has(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

/** Adds a placement of `manifest` (AC-8: the first position scanning rows then columns from (0, 0) is (0, 0), as the reduced size always fits); returns the new config and the new placement, or null when it cannot be added. */
export function addPlacement(
  config: ScreenConfig,
  manifest: WidgetManifest,
): { config: ScreenConfig; placement: Placement } | null {
  if (addBlockedReason(config, manifest)) return null;
  const { panel } = config;
  const { min, default: def } = manifest.size;
  const width = Math.max(min.width, Math.min(def.width, panel.width));
  const height = Math.max(min.height, Math.min(def.height, panel.height));
  const z = config.placements.length === 0 ? 0 : Math.max(...config.placements.map((p) => p.z)) + 1;
  const placement: Placement = {
    id: newId(config, manifest.name),
    widget: { namespace: manifest.namespace, name: manifest.name, version: manifest.version },
    x: 0,
    y: 0,
    width,
    height,
    z,
    config: {},
  };
  return { config: { ...config, placements: [...config.placements, placement] }, placement };
}

/** Moves a placement to (x, y), clamped so it stays inside the panel (AC-9). */
export function movePlacement(config: ScreenConfig, id: string, x: number, y: number): ScreenConfig {
  const { panel } = config;
  return replace(config, id, (p) => ({
    ...p,
    x: clamp(Math.round(x), 0, Math.max(0, panel.width - p.width)),
    y: clamp(Math.round(y), 0, Math.max(0, panel.height - p.height)),
  }));
}

/** Whether a placement of this widget may be resized: it is in the catalogue and the manifest says `resizable`. */
export const canResize = (size: SizeConstraints | undefined): boolean => size?.resizable === true;

/**
 * Resizes a placement to width by height, clamped to the manifest's `min` and `max` and to the panel. A widget that is
 * not resizable, or not in the catalogue (`size` undefined), keeps its stored size.
 */
export function resizePlacement(
  config: ScreenConfig,
  id: string,
  width: number,
  height: number,
  size: SizeConstraints | undefined,
): ScreenConfig {
  if (!size || !size.resizable) return config;
  const { panel } = config;
  return replace(config, id, (p) => {
    const w = Math.max(size.min.width, Math.min(Math.round(width), size.max.width, panel.width - p.x));
    const h = Math.max(size.min.height, Math.min(Math.round(height), size.max.height, panel.height - p.y));
    return { ...p, width: w, height: h };
  });
}

/** The bounds a size field may take for a placement, or null when its size is fixed. */
export function sizeBounds(size: SizeConstraints | undefined): { min: Size; max: Size } | null {
  return size?.resizable ? { min: size.min, max: size.max } : null;
}

export type Reorder = "forward" | "backward" | "front" | "back";

/** Reorders the selection in draw order, then renumbers `z` from 0 at the back; array order is unchanged (AC-10). */
export function reorderPlacement(config: ScreenConfig, id: string, how: Reorder): ScreenConfig {
  const order = drawOrder(config.placements);
  const from = order.findIndex((p) => p.id === id);
  if (from < 0) return config;
  const to = { forward: from + 1, backward: from - 1, front: order.length - 1, back: 0 }[how];
  const target = clamp(to, 0, order.length - 1);
  const [moved] = order.splice(from, 1);
  order.splice(target, 0, moved as Placement);
  const zOf = new Map(order.map((p, i) => [p.id, i]));
  return { ...config, placements: config.placements.map((p) => ({ ...p, z: zOf.get(p.id) as number })) };
}

export function removePlacement(config: ScreenConfig, id: string): ScreenConfig {
  return { ...config, placements: config.placements.filter((p) => p.id !== id) };
}

export function setPlacementConfig(config: ScreenConfig, id: string, value: Placement["config"]): ScreenConfig {
  return replace(config, id, (p) => ({ ...p, config: value }));
}

/** `placement.widget` as a reference. */
export const refOf = (p: Placement): WidgetRef => p.widget;
