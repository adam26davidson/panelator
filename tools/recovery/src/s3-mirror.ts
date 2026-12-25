// The one-way mirror of a local repository directory into a bucket (spec 456 AC-1). Pure: no import, no file, no network.
// Every repository file but a lock is immutable and named by its content, so the mirror only ever adds keys.

export type KeyClass = "config" | "key" | "data" | "index" | "snapshot" | "lock" | "temporary" | "unknown";
export interface Entry { key: string; size: number }
export type MirrorOutcome = "ok" | "conflict" | "unknown-key";
export interface MirrorPlan {
  outcome: MirrorOutcome;
  uploads: Entry[];
  skipped_locks: number;
  skipped_temporary: number;
  conflicts: number;
  unknown: number;
  remote_only: number;
}

const H = "[0-9a-f]{64}";
const PLAIN: Array<[Exclude<KeyClass, "temporary" | "unknown" | "data">, RegExp]> = [
  ["config", /^config$/], ["key", new RegExp(`^keys/${H}$`)], ["index", new RegExp(`^index/${H}$`)],
  ["snapshot", new RegExp(`^snapshots/${H}$`)], ["lock", new RegExp(`^locks/${H}$`)],
];
const DATA = new RegExp(`^data/([0-9a-f]{2})/(${H})$`);

function baseClass(key: string): Exclude<KeyClass, "temporary" | "unknown"> | null {
  for (const [c, re] of PLAIN) if (re.test(key)) return c;
  const d = DATA.exec(key);
  if (d && d[2]!.startsWith(d[1]!)) return "data";
  return null;
}

export function keyClass(key: string): KeyClass {
  const c = baseClass(key);
  if (c !== null) return c;
  const t = /^(.*)-tmp-[A-Za-z0-9]+$/.exec(key);
  if (t && baseClass(t[1]!) !== null) return "temporary";
  return "unknown";
}

export const UPLOAD_ORDER: readonly KeyClass[] = ["config", "key", "data", "index", "snapshot"];

export function orderKeys<T extends { key: string }>(items: T[]): T[] {
  const rank = (k: string): number => UPLOAD_ORDER.indexOf(keyClass(k));
  return [...items].sort((a, b) => rank(a.key) - rank(b.key) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

export function mirrorPlan(local: Entry[], remote: Entry[]): MirrorPlan {
  const remoteSizes = new Map(remote.map((e) => [e.key, e.size] as const));
  const localKeys = new Set(local.map((e) => e.key));
  let skipped_locks = 0, skipped_temporary = 0, conflicts = 0, unknown = 0;
  const uploads: Entry[] = [];
  for (const e of local) {
    const c = keyClass(e.key);
    if (c === "lock") skipped_locks++;
    else if (c === "temporary") skipped_temporary++;
    else if (c === "unknown") unknown++;
    const rs = remoteSizes.get(e.key);
    if (rs !== undefined) { if (rs !== e.size) conflicts++; continue; }
    if (c !== "lock" && c !== "temporary" && c !== "unknown") uploads.push({ key: e.key, size: e.size });
  }
  let remote_only = 0;
  for (const e of remote) if (!localKeys.has(e.key)) remote_only++;
  const outcome: MirrorOutcome = conflicts !== 0 ? "conflict" : unknown !== 0 ? "unknown-key" : "ok";
  return { outcome, uploads: outcome === "ok" ? orderKeys(uploads) : [], skipped_locks, skipped_temporary, conflicts, unknown, remote_only };
}
