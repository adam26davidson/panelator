import { randomUUID } from "node:crypto";
import { link, open, unlink, writeFile, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import type { StatePaths } from "./paths.ts";

/** True when the patch holds nothing but space, tab, CR and LF (or is empty). */
export function patchIsEmpty(d: string | Uint8Array): boolean {
  if (typeof d === "string") return !d.trim();
  return d.every((b) => b === 0x20 || b === 0x09 || b === 0x0d || b === 0x0a);
}

/**
 * Write a patch under `patches/` as `<issue>-<timestamp>[-<kind>][-<n>].patch`. The timestamp has
 * one-second resolution, so `kind` separates the patches one worktree preparation can save in the
 * same second (uncommitted work, then commits) and the exclusive create never overwrites an
 * existing file: a true collision gets a numeric suffix instead.
 */
export async function savePatch(p: StatePaths, issue: number, diffText: string | Uint8Array, now: Date = new Date(), kind?: string): Promise<string | null> {
  if (patchIsEmpty(diffText)) return null;
  return publishPatch(p, issue, now, kind, path => writeFile(path, diffText, { flag: "wx" }));
}

/** Git can write a recovery patch larger than a child process buffer. Publish only a complete, nonempty file. */
export async function savePatchOutput(p: StatePaths, issue: number, now: Date, kind: string | undefined, produce: (file: FileHandle) => Promise<void>): Promise<string | null> {
  const tmp = join(p.patches, `.${randomUUID()}.tmp`);
  const file = await open(tmp, "wx", 0o600);
  try {
    try {
      await produce(file);
      if ((await file.stat()).size === 0) return null;
    } finally {
      await file.close();
    }
    return await publishPatch(p, issue, now, kind, path => link(tmp, path));
  } finally {
    await unlink(tmp);
  }
}

async function publishPatch(p: StatePaths, issue: number, now: Date, kind: string | undefined, create: (path: string) => Promise<void>): Promise<string> {
  const ts = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "");
  const stem = join(p.patches, `${issue}-${ts}${kind ? `-${kind}` : ""}`);
  for (let n = 0; ; n++) {
    const path = n === 0 ? `${stem}.patch` : `${stem}-${n}.patch`;
    try {
      await create(path);
      return path;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
}
