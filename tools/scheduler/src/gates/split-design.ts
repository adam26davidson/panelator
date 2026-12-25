import { parseChildEntries, type ChildEntry } from "../spec/parse.ts";

/**
 * Spec 463 AC-1: the design a split spec PR is read from, the design whose `## Children` gained at least
 * two entries in the PR. Pure: the readers return a file's text on the PR's head or base, null when absent.
 */
export function splitDesign(
  files: string[],
  readHead: (path: string) => string | null,
  readBase: (path: string) => string | null,
  readme: string,
): string | null {
  const entries = (text: string | null): ChildEntry[] => (text === null ? [] : parseChildEntries(text) ?? []);
  const candidates = files.filter((f) => {
    if (!f.startsWith("docs/designs/") || !f.endsWith(".md")) return false;
    const base = entries(readBase(f));
    const slugs = new Set(base.filter((e) => e.kind === "planned").map((e) => e.slug));
    const paths = new Set(base.filter((e) => e.kind === "file").map((e) => e.path));
    const fresh = entries(readHead(f)).filter((e) => (e.kind === "planned" ? !slugs.has(e.slug) : !paths.has(e.path)));
    return fresh.length >= 2;
  });
  if (candidates.length === 0) return null;
  const sorted = [...new Set(candidates)].sort();
  if (sorted.length === 1) return sorted[0]!;
  const named = sorted.filter((p) => readme.includes(p));
  return (named.length > 0 ? named : sorted)[0]!;
}
