import type { WidgetManifest } from "@/shared/api";

/** A host font of `docs/widget-abi.md` "Fonts and text" (spec 379 AC-10). */
export interface HostFont {
  id: number;
  name: string;
  /** The cell height in pixels. */
  cell: number;
  /** The ABI version it is in since, as `major.minor`. */
  since: string;
}

/** AC-10's table: the host fonts. */
export const HOST_FONTS: readonly HostFont[] = [
  { id: 1, name: "Spleen 5×8", cell: 8, since: "0.1" },
  { id: 2, name: "Spleen 8×16", cell: 16, since: "0.1" },
  { id: 3, name: "Unifont", cell: 16, since: "0.2" },
  { id: 4, name: "Unscii-8", cell: 8, since: "0.2" },
];

const minor = (v: string) => Number(v.split(".")[1] ?? 0);

/** The fonts a manifest's `abi` has. */
export function fontsForAbi(abi: string): HostFont[] {
  return HOST_FONTS.filter((f) => minor(f.since) <= minor(abi));
}

/** The names of the root properties of a manifest's config schema that are image properties (spec 349 AC-14; spec 379 AC-8): `x-picker` `image-asset` of type `object`, at the top level only. */
export function imageProperties(manifest: Pick<WidgetManifest, "config_schema"> | undefined): string[] {
  const props = manifest?.config_schema.properties;
  if (typeof props !== "object" || props === null) return [];
  return Object.entries(props as Record<string, unknown>)
    .filter(([, s]) => {
      const schema = s as { "x-picker"?: unknown; type?: unknown } | null;
      return schema?.["x-picker"] === "image-asset" && schema.type === "object";
    })
    .map(([k]) => k);
}
