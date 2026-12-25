// Which object versions make up the repository as it stood at a time (spec 456 AC-2). Pure.
import { keyClass } from "./s3-mirror.ts";

const RANK = ["config", "key", "data", "index", "snapshot"];

export interface VersionEntry { key: string; version_id: string; last_modified: string; delete_marker: boolean }
export interface Selection {
  selected: Array<{ key: string; version_id: string }>;
  skipped_locks: number;
  dropped: number;
  unknown: number;
}

/** `listing` is in the order of a version listing: for one key, newest first. Times are `YYYY-MM-DDTHH:MM:SSZ`, so string order is time order. */
export function selectVersions(listing: VersionEntry[], at: string): Selection {
  const done = new Set<string>();
  const selected: Array<{ key: string; version_id: string }> = [];
  let skipped_locks = 0, dropped = 0, unknown = 0;
  const counted = new Set<string>();
  for (const e of listing) {
    const c = keyClass(e.key);
    if (c === "lock" || c === "unknown" || c === "temporary") {
      if (!counted.has(e.key)) { counted.add(e.key); if (c === "lock") skipped_locks++; else unknown++; }
      continue;
    }
    if (done.has(e.key) || e.last_modified > at) continue;
    done.add(e.key);
    if (e.delete_marker) dropped++;
    else selected.push({ key: e.key, version_id: e.version_id });
  }
  return { selected: selected.sort((a, b) => RANK.indexOf(keyClass(a.key)) - RANK.indexOf(keyClass(b.key)) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)), skipped_locks, dropped, unknown };
}

export interface Unexpected { overwritten: number; "delete-marker": number; "lock-present": number; "unknown-key": number }

/** Counts of keys by code; the result holds no key. A mirror that only adds keys leaves every count at 0. */
export function unexpectedVersions(listing: VersionEntry[]): Unexpected {
  const by = new Map<string, VersionEntry[]>();
  for (const e of listing) by.set(e.key, [...(by.get(e.key) ?? []), e]);
  const r: Unexpected = { overwritten: 0, "delete-marker": 0, "lock-present": 0, "unknown-key": 0 };
  for (const [key, es] of by) {
    const c = keyClass(key);
    if (c === "lock") r["lock-present"]++;
    else if (c === "unknown" || c === "temporary") r["unknown-key"]++;
    if (es.filter((e) => !e.delete_marker).length > 1) r.overwritten++;
    if (es.some((e) => e.delete_marker)) r["delete-marker"]++;
  }
  return r;
}
