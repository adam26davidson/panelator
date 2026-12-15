// The scene a screen maps to (spec 242's mapping, spec 246 AC-9): the editor's screenScene, for the test host.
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
  config: unknown;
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
  placements: { module: string; x: number; y: number; width: number; height: number; z: number; opacity: number; config: unknown; seed: number }[];
}

/** The scene for the screen, at the board's time, with the one tick 0. A placement whose widget has no row is an error. */
export function sceneFor(screen: ScreenConfig, table: readonly ModuleRow[], time: { unix_ms: number; offset_s: number }): Scene {
  return {
    abi: "0.1",
    panel: { width: screen.panel.width, height: screen.panel.height },
    start_unix_ms: time.unix_ms,
    utc_offset_s: time.offset_s,
    ticks: [0],
    assets: [],
    placements: screen.placements.map((p, i) => {
      const row = table.find((r) => r.namespace === p.widget.namespace && r.name === p.widget.name && r.version === p.widget.version);
      if (!row) throw new Error(`no module for widget ${p.widget.namespace}/${p.widget.name} ${p.widget.version}`);
      return { module: row.module, x: p.x, y: p.y, width: p.width, height: p.height, z: p.z, opacity: 255, config: p.config, seed: i + 1 };
    }),
  };
}
