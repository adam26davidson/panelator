import type { Placement, ScreenConfig } from "@/shared/api";

/** One row of the module table (`entities/widget` holds the table; this is its shape). */
interface ModuleRow {
  namespace: string;
  name: string;
  version: string;
  file: string;
}

/** A placement of the conformance profile (`sdk/conformance/README.md`). */
interface ScenePlacement {
  module: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  opacity: number;
  config: Placement["config"];
  seed: number;
}

interface ScreenScene {
  panel: { width: number; height: number };
  placements: ScenePlacement[];
  /** The ids of the placements with no module row. */
  missing: string[];
}

/**
 * The one mapping from a screen to a scene (spec 230 AC-4): the preview of the draft, of the applied screen and the
 * parity test all go through it. A placement whose widget has no row in `table` is listed as missing and not run.
 */
export function screenScene(config: ScreenConfig, table: readonly ModuleRow[]): ScreenScene {
  const placements: ScenePlacement[] = [];
  const missing: string[] = [];
  config.placements.forEach((p, i) => {
    const row = table.find(
      (r) => r.namespace === p.widget.namespace && r.name === p.widget.name && r.version === p.widget.version,
    );
    if (!row) {
      missing.push(p.id);
      return;
    }
    placements.push({
      module: row.file.replace(/\.wasm$/, ""),
      x: p.x,
      y: p.y,
      width: p.width,
      height: p.height,
      z: p.z,
      opacity: 255,
      config: p.config,
      seed: i + 1,
    });
  });
  return { panel: { width: config.panel.width, height: config.panel.height }, placements, missing };
}
