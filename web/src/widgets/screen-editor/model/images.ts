import { type FrameRequest, resolveImages } from "@/entities/asset";
import { imageProperties, manifestFor } from "@/entities/widget";
import type { AssetList, Placement, ScreenConfig, WidgetManifest } from "@/shared/api";

/** A placement's image property names, from the catalogue's manifest for its widget (spec 379 AC-8's rule). */
export const imageKeysOf =
  (catalogue: readonly WidgetManifest[]) =>
  (p: Pick<Placement, "widget">): string[] =>
    imageProperties(manifestFor(catalogue, p.widget));

/** What a placement waits for: the image keys whose frames are named in its resolved config. */
export interface PreviewImages {
  /** The config with each resolvable image value as `ImageFrames`, and the other image keys left out. */
  config: ScreenConfig;
  /** The distinct frames to hold. */
  wanted: FrameRequest[];
  /** The frame names each placement names. */
  names: Map<string, string[]>;
}

/** Resolves a screen's config as the backend's apply does (spec 379 AC-14), by the catalogue and the list. */
export function previewImages(
  config: ScreenConfig,
  catalogue: readonly WidgetManifest[],
  list: AssetList | undefined,
): PreviewImages {
  const keys = imageKeysOf(catalogue);
  const r = resolveImages(config.placements, keys, list);
  const names = new Map<string, string[]>();
  config.placements.forEach((p, i) => {
    const found: string[] = [];
    for (const key of keys(p)) {
      const v = r.configs[i]?.[key] as { name?: unknown; frames?: unknown } | undefined;
      if (v && typeof v.name === "string" && typeof v.frames === "number") found.push(v.name);
    }
    if (found.length > 0) names.set(p.id, found);
  });
  return {
    config: { ...config, placements: config.placements.map((p, i) => ({ ...p, config: r.configs[i] ?? p.config })) },
    wanted: r.wanted,
    names,
  };
}
