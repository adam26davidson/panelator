import type { Asset, AssetList, Fit, ImageFrames, Placement } from "@/shared/api";

/** A size in bytes as text (spec 379 section 3): MB of 1000000 bytes with one decimal, whole kB below 0.1 MB. */
export function sizeText(bytes: number): string {
  if (bytes < 100000) return `${Math.round(bytes / 1000)} kB`;
  return `${Math.round(bytes / 100000) / 10} MB`;
}

/** The name an upload gets from its file's name (AC-5): last extension off, control characters out, 64 characters. */
export function uploadName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
  const clean = Array.from(stem.replace(/[\u0000-\u001f\u007f-\u009f]/g, ""))
    .slice(0, 64)
    .join("");
  return clean === "" ? "image" : clean;
}

/** A thumbnail's size (AC-4): the image's own size scaled by `min(96 / width, 96 / height, 1)`, rounded, each at least 1. */
export function thumbSize(width: number, height: number, box = 96): { w: number; h: number } {
  const k = Math.min(box / width, box / height, 1);
  return { w: Math.max(1, Math.round(width * k)), h: Math.max(1, Math.round(height * k)) };
}

/** The length in milliseconds of an image: the sum over its frames of `delays_ms[i mod length]`. */
export function lengthMs(asset: Pick<Asset, "frames" | "delays_ms">): number {
  const d = asset.delays_ms;
  if (asset.frames <= 1 || d.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < asset.frames; i++) total += d[i % d.length] as number;
  return total;
}

/** What an image is, as one line (AC-2): its size in pixels, then `Still` or its frames and length. */
export function assetFacts(asset: Asset): string {
  const kind = asset.frames === 1 ? "Still" : `${asset.frames} frames, ${(lengthMs(asset) / 1000).toFixed(1)} s`;
  return `${asset.width} × ${asset.height} px · ${kind}`;
}

/** Spec 349 AC-2's name of an image's frames at a size and fit. */
export function framesName(asset: string, width: number, height: number, fit: Fit | undefined): string {
  return `${asset}-${width}x${height}-${fit ?? "contain"}`;
}

/** The bytes an image takes on the board at a size (AC-9). */
export const framesBytes = (width: number, height: number, frames: number) => width * height * 3 * frames;

/** The most frames that fit the cap at a size (AC-9). */
export const maxFrames = (assetBytes: number, width: number, height: number) =>
  Math.floor(assetBytes / (width * height * 3));

/** The frames the preview needs: the name the config will carry and what asks for them. */
export interface FrameRequest {
  name: string;
  asset: string;
  width: number;
  height: number;
  fit: Fit;
  frames: number;
}

export type LeftOut = "no value" | "not an image value" | "not in the list" | "over the cap";

export interface Resolved {
  /** Each placement's config, in the placements' order, with each resolvable image value as `ImageFrames`. */
  configs: Placement["config"][];
  /** The distinct frames to fetch. */
  wanted: FrameRequest[];
  /** Each image key left out of a config, and why. */
  leftOut: { placement: string; key: string; reason: LeftOut }[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FITS = ["contain", "cover", "stretch"];

/** A value is an `ImageAsset`: an object with a UUID `asset` and, when there, a known `fit`. */
export function asImageAsset(v: unknown): { asset: string; fit?: Fit } | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const o = v as { asset?: unknown; fit?: unknown };
  if (typeof o.asset !== "string" || !UUID.test(o.asset)) return undefined;
  if (o.fit !== undefined && !FITS.includes(o.fit as string)) return undefined;
  return o.fit === undefined ? { asset: o.asset } : { asset: o.asset, fit: o.fit as Fit };
}

/**
 * Resolves a screen's configs as the backend's apply does (AC-14), a pure function of the placements, the image keys
 * of each placement's widget and the list. A value that is not ready leaves its key out and fetches nothing.
 */
export function resolveImages(
  placements: readonly Pick<Placement, "id" | "width" | "height" | "config" | "widget">[],
  imageKeys: (p: Pick<Placement, "widget">) => string[],
  list: AssetList | undefined,
): Resolved {
  const wanted = new Map<string, FrameRequest>();
  const leftOut: Resolved["leftOut"] = [];
  const configs = placements.map((p) => {
    const keys = imageKeys(p);
    if (keys.length === 0) return p.config;
    const config = { ...p.config };
    for (const key of keys) {
      const value = config[key];
      const out = (reason: LeftOut) => {
        delete config[key];
        leftOut.push({ placement: p.id, key, reason });
      };
      if (value === undefined) {
        out("no value");
        continue;
      }
      const image = asImageAsset(value);
      if (!image) {
        out("not an image value");
        continue;
      }
      const asset = list?.assets.find((a) => a.id === image.asset);
      if (!list || !asset) {
        out("not in the list");
        continue;
      }
      if (framesBytes(p.width, p.height, asset.frames) > list.budget.asset_bytes) {
        out("over the cap");
        continue;
      }
      const fit = image.fit ?? "contain";
      const name = framesName(asset.id, p.width, p.height, fit);
      const frames: ImageFrames = {
        name,
        width: p.width,
        height: p.height,
        frames: asset.frames,
        delays_ms: asset.delays_ms,
      };
      config[key] = frames;
      if (!wanted.has(name))
        wanted.set(name, { name, asset: asset.id, width: p.width, height: p.height, fit, frames: asset.frames });
    }
    return config;
  });
  return { configs, wanted: [...wanted.values()], leftOut };
}

/** The draft's distinct frames together (AC-9): over every image property of every placement whose image is in the list. */
export function draftTotals(
  placements: readonly Pick<Placement, "width" | "height" | "config" | "widget">[],
  imageKeys: (p: Pick<Placement, "widget">) => string[],
  list: AssetList | undefined,
): { bytes: number; names: number } {
  const seen = new Map<string, number>();
  for (const p of placements)
    for (const key of imageKeys(p)) {
      const image = asImageAsset(p.config[key]);
      const asset = image && list?.assets.find((a) => a.id === image.asset);
      if (!image || !asset) continue;
      seen.set(framesName(asset.id, p.width, p.height, image.fit), framesBytes(p.width, p.height, asset.frames));
    }
  let bytes = 0;
  for (const b of seen.values()) bytes += b;
  return { bytes, names: seen.size };
}
