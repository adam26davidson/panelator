import { readFileSync } from "node:fs";
import { join } from "node:path";
import { newFonts, suite } from "./files.ts";
import type { Font } from "./font.ts";
import { parseFont, parseHexFont } from "./font.ts";
import { type LoadedModule, loadModule } from "./module.ts";
import { type Asset, createScene, type Environment, type PlacementSpec, type Scene, type SceneInit } from "./scene.ts";
import { assemble, type ModuleSpec } from "./testwasm.ts";

// Test helpers: build a scene of hand-assembled modules.
export const fonts = {
  1: parseFont(readFileSync(join(suite, "fonts", "spleen-5x8.bdf"), "utf8")),
  2: parseFont(readFileSync(join(suite, "fonts", "spleen-8x16.bdf"), "utf8")),
};

let newer: { 3: Font; 4: Font } | undefined;
/** Fonts 3 and 4, parsed on first use and once: the Unifont file is slow to parse. */
export function fonts34(): { 3: Font; 4: Font } {
  if (!newer) {
    const t = newFonts();
    newer = { 3: parseFont(t[3]), 4: parseHexFont(t[4]) };
  }
  return newer;
}

export const fixedEnv = (unixMs = 1000n, offsetS = 0, rnd: () => number = () => 7): Environment => ({
  time: () => ({ unixMs, offsetS }),
  random: () => rnd,
});

export interface Place extends Omit<PlacementSpec, "module" | "opacity" | "x" | "y" | "z"> {
  spec: ModuleSpec;
  x?: number;
  y?: number;
  z?: number;
  opacity?: number;
}

export async function sceneOf(
  panel: { width: number; height: number },
  places: Place[],
  extra: { assets?: Asset[]; environment?: Environment; onLog?: SceneInit["onLog"] } = {},
): Promise<Scene> {
  const placements: PlacementSpec[] = [];
  for (const p of places) {
    const { spec, ...rest } = p;
    placements.push({ x: 0, y: 0, z: 0, opacity: 255, ...rest, module: await loadModule(assemble(spec)) });
  }
  return createScene({
    panel,
    fonts: places.some((p) => (p.spec.version ?? 1) >= 2) ? { ...fonts, ...fonts34() } : fonts,
    ...(extra.onLog ? { onLog: extra.onLog } : {}),
    assets: extra.assets ?? [],
    placements,
    environment: extra.environment ?? fixedEnv(),
  });
}

/** A scene of modules that are already loaded (or built by hand), 1 by 1 each, side by side in a row. */
export function sceneOfLoaded(
  modules: readonly { module: LoadedModule; name?: string }[],
  environment: Environment = fixedEnv(),
): Promise<Scene> {
  return createScene({
    panel: { width: modules.length, height: 1 },
    fonts: modules.some((m) => m.module.abi >= 2) ? { ...fonts, ...fonts34() } : fonts,
    assets: [],
    placements: modules.map((m, x) => ({ ...m, x, y: 0, width: 1, height: 1, z: 0, opacity: 255 })),
    environment,
  });
}

/** The set pixels of a white-on-black frame as rows of 0 and 1. */
export function bitmap(scene: Scene): number[][] {
  const { width, height } = scene.panel;
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => (scene.frame[(y * width + x) * 3] === 255 ? 1 : 0)),
  );
}

export const WHITE = -1; // 0xFFFFFFFF as an i32
