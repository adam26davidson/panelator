// The report document (spec 431 AC-11 to AC-14). It holds catalog ids, root kinds, counts and times to the second,
// and nothing else: no path, no name, no link target, no error text.
import type { Catalog, Dataset } from "./catalog.ts";
import { rulesOf } from "./catalog.ts";
import type { Limits, RootScan, Tally } from "./scan.ts";

export const STATES = ["unknown", "not-present", "denied", "excluded", "rebuildable", "local-copy-only", "remotely-protected", "restore-verified"] as const;
export type State = (typeof STATES)[number];
export const GAP_CODES = [
  "root-missing", "root-denied", "root-not-a-directory", "root-link", "entry-limit", "depth-limit", "directory-denied", "mount-not-crossed",
  "entry-unreadable", "link-not-followed", "unclassified-entries", "root-not-named", "no-local-root", "local-copy-only", "unique-work-unmeasured", "policy-undecided",
] as const;
export interface Gap { code: string; root: number | null; dataset: string | null }

export interface NamedRoot { kind: string; scan: RootScan }
export interface ReportInput { catalog: Catalog; roots: NamedRoot[]; limits: Limits; hostLabel: string; now: Date }

const iso = (ms: number | null): string | null => (ms === null ? null : `${new Date(ms).toISOString().slice(0, 19)}Z`);
const startsWith = (full: string[], pre: string[]): boolean => pre.length <= full.length && pre.every((s, i) => s === full[i]);
const INCOMPLETE = ["depth-limit", "mount-not-crossed", "directory-denied", "entry-unreadable", "link-not-followed"];
const POLICY = ["snapshot", "frequency", "retention", "priority", "validation", "restore"] as const;

const hasEntry = (t: Tally | undefined): boolean => !!t && t.files + t.directories + t.links + t.other + t.unreadable > 0;

/** Whether an unreadable directory lies above the dataset's rules (spec 567 AC-3): the root's own listing reaches every rule. */
export function listingLost(d: Dataset, kind: string, scan: RootScan, catalog: Catalog): boolean {
  const rules = rulesOf(catalog, kind).filter((r) => r.dataset.id === d.id);
  return scan.unreadableDirs.some((u) => rules.some((r) => (u.length === 0 ? true : r.segments.length > u.length && startsWith(r.segments, u))));
}

export function datasetState(d: Dataset, kind: string, scan: RootScan, catalog: Catalog): { state: State; complete: boolean } {
  const rules = rulesOf(catalog, kind).filter((r) => r.dataset.id === d.id);
  const t = scan.datasets.get(d.id);
  const entry = hasEntry(t);
  const above = (code: string[]): boolean => scan.notEntered.some((n) => code.includes(n.code) && rules.some((r) => r.segments.length > n.segments.length && startsWith(r.segments, n.segments)));
  const own = scan.notEntered.some((n) => n.code === "directory-denied" && (n.dataset === d.id || rules.some((r) => startsWith(r.segments, n.segments))));
  const lost = listingLost(d, kind, scan, catalog);
  const complete = scan.status === "scanned" && !own && !lost && !above(["depth-limit", "mount-not-crossed"]) && !(t && INCOMPLETE.some((c) => t.reasons.has(c)));
  let state: State;
  if (scan.status === "denied" || own) state = "denied";
  else if (scan.status === "not-a-directory" || scan.status === "link") state = "unknown";
  else if (scan.status === "missing") state = "not-present";
  else if ((!entry && (scan.status === "truncated" || lost)) || above(["depth-limit", "mount-not-crossed"])) state = "unknown";
  else if (!entry) state = "not-present";
  else if (d.treatment === "exclude" && d.exclusion === "rebuildable") state = "rebuildable";
  else if (d.treatment === "exclude") state = "excluded";
  else state = "local-copy-only";
  return { state, complete };
}

const undecided = (d: Dataset): boolean => d.treatment === "protect" && POLICY.some((k) => d[k] === "undecided");

export function buildReport(inp: ReportInput): { document: Record<string, unknown>; healthy: boolean } {
  const { catalog } = inp;
  const gaps = new Map<string, Gap>();
  const gap = (code: string, root: number | null, dataset: string | null): void => { gaps.set(`${root}\u0000${dataset}\u0000${code}`, { code, root, dataset }); };
  const named = new Set(inp.roots.map((r) => r.kind));
  const roots = inp.roots.map((r, index) => {
    const s = r.scan;
    if (s.status === "missing") gap("root-missing", index, null);
    if (s.status === "denied") gap("root-denied", index, null);
    if (s.status === "not-a-directory") gap("root-not-a-directory", index, null);
    if (s.status === "link") gap("root-link", index, null);
    if (s.status === "truncated") gap("entry-limit", index, null);
    for (const n of s.notEntered) gap(n.code, index, n.dataset);
    if (s.unreadableDatasets.has(null)) gap("entry-unreadable", index, null);
    if (s.unclassified.entries > 0) gap("unclassified-entries", index, null);
    const datasets = catalog.datasets.filter((d) => d.match.some((m) => m.root === r.kind)).sort((a, b) => (a.id < b.id ? -1 : 1)).map((d) => {
      const t = s.datasets.get(d.id);
      const { state, complete } = datasetState(d, r.kind, s, catalog);
      const secret = d.privacy === "secret";
      const top = d.measure === "top-level";
      const c = (n: number | undefined): number | null => (secret ? null : (n ?? 0));
      const b = (n: number | undefined): number | null => (secret || top ? null : (n ?? 0));
      const present = hasEntry(t);
      const reasonSet = new Set(t?.reasons ?? []);
      if (listingLost(d, r.kind, s, catalog)) reasonSet.add("entry-unreadable");
      for (const code of reasonSet) if (INCOMPLETE.includes(code)) gap(code, index, d.id);
      if (state === "local-copy-only") gap("local-copy-only", index, d.id);
      let unique: Record<string, unknown>;
      if (d.unique_work === "none") unique = { kind: "none" };
      else if (d.unique_work === "saved") unique = { kind: "saved", files: c(t?.files), bytes: b(t?.bytes) };
      else { unique = { kind: "possible", measured: false }; if (present) gap("unique-work-unmeasured", index, d.id); }
      return {
        id: d.id, state, complete, privacy: d.privacy, treatment: d.treatment,
        files: c(t?.files), directories: c(t?.directories), links: c(t?.links), other: c(t?.other),
        bytes: b(t?.bytes), allocated_bytes: b(t?.allocated),
        newest_mtime: secret ? null : iso(t?.newest ?? null), oldest_mtime: secret ? null : iso(t?.oldest ?? null),
        unique_work: unique, reasons: [...reasonSet].sort(),
      };
    });
    return {
      index, kind: r.kind, status: s.status, entries: s.entries, links: s.links, mount_boundaries: s.mountBoundaries,
      denied_directories: s.deniedDirectories, unreadable_entries: s.unreadableEntries, datasets,
      unclassified: { entries: s.unclassified.entries, top_level_entries: s.unclassified.topLevel, files: s.unclassified.files, bytes: s.unclassified.bytes, allocated_bytes: s.unclassified.allocated },
    };
  });
  const notScanned: Array<{ id: string; state: State; reason: string }> = [];
  for (const d of [...catalog.datasets].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (d.match.some((m) => named.has(m.root))) continue;
    const state: State = d.treatment === "exclude" ? (d.exclusion === "rebuildable" ? "rebuildable" : "excluded") : "unknown";
    const reason = d.match.length === 0 ? "no-local-root" : "root-not-named";
    notScanned.push({ id: d.id, state, reason });
    if (state === "unknown") gap(reason, null, d.id);
  }
  for (const d of catalog.datasets) if (undecided(d)) gap("policy-undecided", null, d.id);
  const rootKey = (g: Gap): number => (g.root === null ? Number.MAX_SAFE_INTEGER : g.root);
  const sorted = [...gaps.values()].sort((a, b) => rootKey(a) - rootKey(b) || (a.dataset ?? "").localeCompare(b.dataset ?? "") || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const healthy = sorted.length === 0;
  return {
    healthy,
    document: {
      format: "panelator-recovery-inventory", version: 1, catalog_version: catalog.version, observed_at: iso(inp.now.getTime()), host_label: inp.hostLabel,
      limits: { max_depth: inp.limits.max_depth, max_entries: inp.limits.max_entries }, roots, not_scanned: notScanned, gaps: sorted, healthy,
    },
  };
}
