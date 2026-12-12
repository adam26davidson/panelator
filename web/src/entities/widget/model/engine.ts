import { type LoadedModule, loadModule, parseFont } from "@panelator/simulator";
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
let fonts: Promise<{ 1: ReturnType<typeof parseFont>; 2: ReturnType<typeof parseFont> }> | undefined;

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

/** The two bitmap fonts of the suite, fetched once per page load. */
export function loadFonts() {
  fonts ??= Promise.all([fetchOk("fonts/spleen-5x8.bdf"), fetchOk("fonts/spleen-8x16.bdf")])
    .then(async ([a, b]) => ({ 1: parseFont(await a.text()), 2: parseFont(await b.text()) }))
    .catch((error: unknown) => {
      fonts = undefined;
      throw error;
    });
  return fonts;
}
