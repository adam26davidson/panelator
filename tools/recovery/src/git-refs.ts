// An explicit allow list: no default and no selection by object type.
export interface GitRef { name: string; object: string }
export const byteOrder = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));
export const refOrder = (a: GitRef, b: GitRef): number => byteOrder(a.name, b.name);
export function validRef(name: string): boolean {
  return name.startsWith("refs/") && !/[\x00-\x20\x7f~^:?\[\\*]/.test(name) && !name.includes("..") && !name.includes("@{") && !name.endsWith(".") && name.split("/").every((s) => s !== "" && !s.startsWith(".") && !s.endsWith(".lock"));
}
export function validAllow(entry: string): boolean {
  const wild = entry.endsWith("/*");
  const name = wild ? entry.slice(0, -1) + "placeholder" : entry;
  if (!validRef(name)) return false;
  const s = name.split("/");
  return (s[1] === "heads" || s[1] === "tags") ? s.length >= 3 : s[1] === "remotes" && s.length >= 4;
}
export type NotArchived = { heads: number; tags: number; remotes: number; stash: number; notes: number; other: number };
export type RefSelection = { status: "refused"; code: "allow-empty" | "allow-invalid" | "allow-duplicate" | "allow-unmatched" } | { status: "selected"; refs: GitRef[]; wildcards: Array<{ allow: string; count: number }>; not_archived: NotArchived };
export function selectRefs(allow: string[], refs: GitRef[]): RefSelection {
  if (allow.length === 0) return { status: "refused", code: "allow-empty" };
  if (allow.some((e) => !validAllow(e))) return { status: "refused", code: "allow-invalid" };
  if (new Set(allow).size !== allow.length) return { status: "refused", code: "allow-duplicate" };
  if (allow.some((e) => !e.endsWith("/*") && !refs.some((r) => r.name === e))) return { status: "refused", code: "allow-unmatched" };
  const selected = (name: string): boolean => allow.some((e) => e.endsWith("/*") ? name.startsWith(e.slice(0, -1)) : name === e);
  const not_archived: NotArchived = { heads: 0, tags: 0, remotes: 0, stash: 0, notes: 0, other: 0 };
  for (const r of refs.filter((r) => !selected(r.name))) { const k = r.name === "refs/stash" ? "stash" : r.name.split("/")[1]; not_archived[k === "heads" || k === "tags" || k === "remotes" || k === "notes" || k === "stash" ? k : "other"]++; }
  return { status: "selected", refs: refs.filter((r) => selected(r.name)).sort(refOrder), wildcards: allow.filter((e) => e.endsWith("/*")).sort(byteOrder).map((e) => ({ allow: e, count: refs.filter((r) => r.name.startsWith(e.slice(0, -1))).length })), not_archived };
}
