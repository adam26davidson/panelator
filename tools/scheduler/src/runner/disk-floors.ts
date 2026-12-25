import { statfs } from "node:fs/promises";

/**
 * Spec 059 AC-3: before a run is launched, the volumes it writes to must have room. The floors change when the host
 * does, so they are constants, not parameters.
 */
export const MIN_FREE_BYTES = 512 * 2 ** 20;
export const MIN_FREE_INODES = 1000;

/** Spec 114 AC-2: under these the scheduler cannot write its own state; the volume of the state root pauses it. */
export const STATE_WRITE_FLOOR_BYTES = 64 * 2 ** 20;
export const STATE_WRITE_FLOOR_INODES = 100;

/**
 * Spec 064: the scheduler's own sweep of the temp and state volumes. Under these floors a volume has room for one more
 * test run at most; spec 059's launch floors are lower. The values change with the host, by a reviewed PR.
 */
export const SWEEP_FREE_BYTES = 2 * 2 ** 30;
export const SWEEP_FREE_INODES = 100_000;

/** `inodes` is null when the volume reports none (btrfs), which is then not judged on inodes. `used` is the volume's bytes in use (spec 323 AC-4). */
export type FreeSpace = { bytes: number; inodes: number | null; used?: number };

export async function statfsFreeSpace(path: string): Promise<FreeSpace> {
  const s = await statfs(path);
  return {
    bytes: Number(s.bavail) * Number(s.bsize),
    inodes: Number(s.files) > 0 ? Number(s.ffree) : null,
    used: (Number(s.blocks) - Number(s.bfree)) * Number(s.bsize),
  };
}
