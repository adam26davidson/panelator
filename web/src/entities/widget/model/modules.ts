import type { WidgetManifest, WidgetRef } from "@/shared/api";
import clockManifest from "../../../../../widgets/clock/manifest.json?raw";
import imageManifest from "../../../../../widgets/image/manifest.json?raw";

/** One module the web app ships: the widget's reference and its file under `/sim/modules/`. */
export interface ModuleRow {
  namespace: string;
  name: string;
  version: string;
  file: string;
}

function rowOf(manifestText: string, file: string): ModuleRow {
  const m = JSON.parse(manifestText) as WidgetRef;
  return { namespace: m.namespace, name: m.name, version: m.version, file };
}

/** The module table (spec 230 AC-3): the built-in widgets this app can preview, read from their manifests at build time. */
export const MODULE_TABLE: readonly ModuleRow[] = [
  rowOf(clockManifest, "clock.wasm"),
  rowOf(imageManifest, "image.wasm"),
];

const same = (a: WidgetRef, b: WidgetRef) =>
  a.namespace === b.namespace && a.name === b.name && a.version === b.version;

/** The row whose namespace, name and version all equal the reference's; a different version has no row. */
export function moduleFor(table: readonly ModuleRow[], ref: WidgetRef): ModuleRow | undefined {
  return table.find((row) => same(row, ref));
}

/** The catalogue's manifest for a widget reference, by exact namespace, name and version. */
export function manifestFor(
  catalogue: readonly WidgetManifest[] | undefined,
  ref: WidgetRef,
): WidgetManifest | undefined {
  return catalogue?.find((m) => same(m, ref));
}
