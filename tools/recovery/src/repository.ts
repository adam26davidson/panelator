// The repository interface (spec 449 AC-2): the types by which a capture uses a repository. No code here touches a file,
// a process or a key, and there is no operation that removes a point or repository data or changes a key.

export type Outcome =
  | "ok" | "key-unavailable" | "wrong-key" | "no-repository" | "locked" | "failed" | "no-exit" | "incompatible-version" | "bad-output";

export interface PointInfo { id: string; run: string; checkpoint: string }

export interface Failure { outcome: Exclude<Outcome, "ok"> }
export type StoreResult = Failure | { outcome: "ok"; point: string; bytes_processed: number; bytes_added: number };
export type PointsResult = Failure | { outcome: "ok"; points: PointInfo[]; foreign: number };
export type VersionResult = Failure | { outcome: "ok"; version: string };
export type PlainResult = Failure | { outcome: "ok" };

export interface Repository {
  readonly kind: string;
  readonly location: string;
  version(): VersionResult;
  init(): PlainResult;
  /** `checkpoint` is `YYYY-MM-DDTHH:MM:SSZ`. */
  store(setDir: string, tag: { run: string; checkpoint: string }): StoreResult;
  /** Oldest checkpoint first. */
  points(): PointsResult;
  verify(options: { readData: boolean }): PlainResult;
  restore(point: string, target: string): PlainResult;
  clearStaleLocks(): PlainResult;
}

/** A problem word unless the path is an absolute local directory path the tool cannot read as a remote location. */
export function checkLocation(path: string): "type" | "not-absolute" | "colon" | "nul" | "dot-segment" | null {
  if (typeof path !== "string") return "type";
  if (path.includes("\0")) return "nul";
  if (path.includes(":")) return "colon";
  if (!path.startsWith("/")) return "not-absolute";
  if (path.split("/").some((s) => s === "." || s === "..")) return "dot-segment";
  return null;
}
