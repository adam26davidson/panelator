import { fontText, type LoadedModule, loadModule, parseFont, parseHexFont } from "@panelator/simulator";
import type { ModuleRow } from "./modules";

const BASE = "/sim";

async function fetchOk(path: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/${path}`);
  } catch (error) {
    throw new Error(`${path}: could not be fetched (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!response.ok) throw new Error(`${path}: could not be fetched (${response.status})`);
  return response;
}

const modules = new Map<string, Promise<LoadedModule>>();
let spleen: Promise<{ 1: Font; 2: Font }> | undefined;
let newer: Promise<{ 3: Font; 4: Font }> | undefined;

/** A module of the table, fetched and compiled once per page load and kept (spec 230 AC-3). */
export function loadRow(row: ModuleRow): Promise<LoadedModule> {
  let loaded = modules.get(row.file);
  if (!loaded) {
    loaded = fetchOk(`modules/${row.file}`)
      .then(async (r) => loadModule(new Uint8Array(await r.arrayBuffer())))
      .catch((error: unknown) => {
        modules.delete(row.file);
        throw error;
      });
    modules.set(row.file, loaded);
  }
  return loaded;
}

type Font = ReturnType<typeof parseFont>;
export type SceneFonts = { 1: Font; 2: Font; 3?: Font; 4?: Font };

/** The two bitmap fonts of the suite, fetched once per page load. */
function loadSpleen(): Promise<{ 1: Font; 2: Font }> {
  spleen ??= Promise.all([fetchOk("fonts/spleen-5x8.bdf"), fetchOk("fonts/spleen-8x16.bdf")])
    .then(async ([a, b]) => ({ 1: parseFont(await a.text()), 2: parseFont(await b.text()) }))
    .catch((error: unknown) => {
      spleen = undefined;
      throw error;
    });
  return spleen;
}

/** Unifont and Unscii-8 (ABI 0.2), fetched once per page load. */
function loadNewer(): Promise<{ 3: Font; 4: Font }> {
  newer ??= Promise.all([fetchOk("fonts/unifont-18.0.02.bdf.gz"), fetchOk("fonts/unscii-8.hex")])
    .then(async ([a, b]) => ({
      3: parseFont(await fontText(new Uint8Array(await a.arrayBuffer()))),
      4: parseHexFont(await fontText(new Uint8Array(await b.arrayBuffer()))),
    }))
    .catch((error: unknown) => {
      newer = undefined;
      throw error;
    });
  return newer;
}

/**
 * The fonts a scene of `modules` needs: the two Spleen files, and Unifont and Unscii-8 too when a module states ABI
 * 0.2 or later (spec 378 AC-17).
 */
export async function loadFonts(modules: readonly Pick<LoadedModule, "abi">[]): Promise<SceneFonts> {
  const base = await loadSpleen();
  if (!modules.some((m) => (m.abi & 0xffff) >= 2 || m.abi >>> 16 > 0)) return base;
  return { ...base, ...(await loadNewer()) };
}
