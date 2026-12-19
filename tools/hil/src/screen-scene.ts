// The scene a screen maps to (spec 242's mapping, spec 309 AC-9), for the test host: the web app's screenScene, with the
// time the board's frame dump gave.
export interface ModuleRow {
  namespace: string;
  name: string;
  version: string;
  module: string;
}

export interface ScreenPlacement {
  id: string;
  widget: { namespace: string; name: string; version: string };
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  config: Record<string, unknown>;
}

export interface ScreenConfig {
  panel: { width: number; height: number };
  placements: ScreenPlacement[];
}

export interface Scene {
  abi: "0.1";
  panel: { width: number; height: number };
  start_unix_ms: number;
  utc_offset_s: number;
  ticks: number[];
  assets: never[];
  placements: { module: string; x: number; y: number; width: number; height: number; z: number; opacity: number; config: Record<string, unknown>; seed: number }[];
}

/** The scene with the one tick 0, and the ids of the placements whose widget has no row, which are not run. */
export function sceneFor(screen: ScreenConfig, table: readonly ModuleRow[], time: { unix_ms: number; offset_s: number }): { scene: Scene; missing: string[] } {
  const placements: Scene["placements"] = [];
  const missing: string[] = [];
  screen.placements.forEach((p, i) => {
    const row = table.find((r) => r.namespace === p.widget.namespace && r.name === p.widget.name && r.version === p.widget.version);
    if (!row) {
      missing.push(p.id);
      return;
    }
    placements.push({ module: row.module, x: p.x, y: p.y, width: p.width, height: p.height, z: p.z, opacity: 255, config: p.config, seed: i + 1 });
  });
  const scene: Scene = {
    abi: "0.1",
    panel: { width: screen.panel.width, height: screen.panel.height },
    start_unix_ms: time.unix_ms,
    utc_offset_s: time.offset_s,
    ticks: [0],
    assets: [],
    placements,
  };
  return { scene, missing };
}
