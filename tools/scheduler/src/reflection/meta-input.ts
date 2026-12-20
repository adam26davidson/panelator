/**
 * Spec 325: the meta-reflection's initial prompt carries a bounded overview of its canonical reflection input; the whole
 * input is written as evidence files in the run's directory. A presentation only: the canonical input is not changed.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const META_OVERVIEW_MAX_BYTES = 96 * 1024;
export const META_PROMPT_MAX_BYTES = 128 * 1024;
export const META_PREVIEW_CODE_POINTS = 240;
export const META_OVERVIEW_FORMAT = "meta-reflection-overview-v1";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const bytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v));

export type ManifestEntry =
  | { field: string; type: "array"; count: number; directory: string; file_pattern: string }
  | { field: string; type: "value"; path: string };

export interface Preview { total: number; shown: number; complete: boolean; entries: unknown[] }

export interface MetaOverview {
  format: typeof META_OVERVIEW_FORMAT;
  agent: unknown;
  period: unknown;
  canonical_input_path: string;
  canonical_input_pointer: string;
  manifest: ManifestEntry[];
  timelines: { qualifying_issues: number; runs: number; run_outcomes: Record<string, number>; total_cost_usd: number };
  previews: Record<string, Preview>;
}

/** The canonical object as `input.json` holds it: what JSON keeps. */
const asJson = (input: Rec): Rec => JSON.parse(JSON.stringify(input)) as Rec;

function manifestOf(input: Rec, dir: string): ManifestEntry[] {
  return Object.entries(input).map(([field, value]) => {
    // Field names are the scheduler's own; this keeps any other from naming a path.
    if (!/^[a-z][a-z_]*$/.test(field)) throw new Error(`meta input: unexpected field name ${JSON.stringify(field)}`);
    return Array.isArray(value)
      ? { field, type: "array", count: value.length, directory: join(dir, field), file_pattern: join(dir, field, "{index}.json") }
      : { field, type: "value", path: join(dir, `${field}.json`) };
  });
}

/** Cuts the named prose fields of a preview entry, and says which were cut. */
function cut(entry: Rec, fields: string[]): Rec {
  const shortened: string[] = [];
  for (const f of fields) {
    const v = entry[f];
    if (typeof v !== "string") continue;
    const points = Array.from(v);
    if (points.length <= META_PREVIEW_CODE_POINTS) continue;
    entry[f] = points.slice(0, META_PREVIEW_CODE_POINTS).join("");
    shortened.push(f);
  }
  return shortened.length ? { ...entry, shortened } : entry;
}

/** Each element with its canonical index, ordered by `compare`; ties go to the later index. */
function indexed(values: unknown, compare: (a: Rec, b: Rec) => number): { v: Rec; index: number }[] {
  return list(values).map((v, index) => ({ v: rec(v), index })).sort((a, b) => compare(a.v, b.v) || b.index - a.index);
}
const latest = (key: string) => (a: Rec, b: Rec): number => (str(a[key]) < str(b[key]) ? 1 : str(a[key]) > str(b[key]) ? -1 : 0);
const canonicalOrder = (values: unknown): { v: Rec; index: number }[] => list(values).map((v, index) => ({ v: rec(v), index }));
const issuesOf = (fates: unknown): unknown[] => list(fates).map((f) => rec(f).issue);

/** The preview sections in priority order (AC-2), each with every candidate entry. */
function sections(input: Rec): [string, unknown[]][] {
  const report = rec(input.metrics);
  const metrics = canonicalOrder(report.metrics).map(({ v, index }) => cut({ index, ...v }, ["description", "rationale"]));
  const plans = indexed(input.previous_plans, latest("at")).map(({ v, index }) => {
    const plan = rec(v.plan);
    return {
      index, agent: v.agent, at: v.at, plan_key: v.plan_key, plan_issue: v.plan_issue, ...cut({ title: v.title }, ["title"]),
      items: list(plan.items).map((i) => { const x = rec(i); return cut({ title: x.title, class: x.class, kind: x.kind, existing_issue: x.existing_issue }, ["title"]); }),
      filed: v.filed, pointed_at: v.pointed_at,
      deferred: list(v.deferred).map((d) => cut({ title: rec(d).title }, ["title"])),
    };
  });
  const questions = indexed(input.open_questions, latest("sent_at")).map(({ v, index }) => cut({ index, ...v }, ["question"]));
  const definitions = canonicalOrder(input.metric_definitions).map(({ v, index }) => ({ index, file: v.file }));
  const history = indexed(input.all_plans, latest("at")).map(({ v, index }) =>
    cut({ index, agent: v.agent, at: v.at, plan_issue: v.plan_issue, plan_key: v.plan_key, title: v.title, filed: issuesOf(v.filed), pointed_at: issuesOf(v.pointed_at) }, ["title"]));
  const snapshots = indexed(input.snapshots, latest("at")).map(({ v, index }) => ({ index, at: v.at, agent: v.agent }));
  const botIssues = indexed(input.open_bot_issues, (a, b) => Number(b.number) - Number(a.number)).map(({ v, index }) =>
    cut({ index, number: v.number, title: v.title, labels: v.labels, age_days: v.age_days }, ["title"]));
  const covered = new Set(["agent", "period", "metrics", "previous_plans", "open_questions", "metric_definitions", "all_plans", "snapshots", "open_bot_issues", "issues"]);
  const context = Object.entries(input).filter(([field]) => !covered.has(field)).map(([field, value]) => ({ field, value }));
  return [
    ["current_metrics", metrics], ["latest_plans", plans], ["open_questions", questions], ["metric_definitions", definitions],
    ["historical_plans", history], ["snapshots", snapshots], ["open_bot_issues", botIssues], ["context", context],
  ];
}

function timelinesOf(issues: unknown): MetaOverview["timelines"] {
  const outcomes: Record<string, number> = {};
  let runs = 0, cost = 0;
  for (const issue of list(issues)) {
    cost += Number(rec(issue).total_cost_usd) || 0;
    for (const run of list(rec(issue).runs)) {
      runs++;
      const outcome = String(rec(run).outcome);
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    }
  }
  return { qualifying_issues: list(issues).length, runs, run_outcomes: Object.fromEntries(Object.entries(outcomes).sort(([a], [b]) => (a < b ? -1 : 1))), total_cost_usd: cost };
}

/** The overview of `input` as compact JSON at most `META_OVERVIEW_MAX_BYTES`; throws when its mandatory part is larger. */
export function buildMetaOverview(canonical: Rec, evidenceDir: string, canonicalPath: string): MetaOverview {
  const input = asJson(canonical);
  const candidates = sections(input);
  const report = rec(input.metrics);
  const overview: MetaOverview = {
    format: META_OVERVIEW_FORMAT, agent: input.agent ?? null, period: input.period ?? null,
    canonical_input_path: canonicalPath, canonical_input_pointer: "/events/input",
    manifest: manifestOf(input, evidenceDir), timelines: timelinesOf(input.issues), previews: {},
  };
  // Sized with `shown` at its widest and `complete: false`, so filling them in never grows the text past the count.
  for (const [name, all] of candidates) {
    overview.previews[name] = {
      total: all.length, shown: all.length, complete: false,
      ...(name === "current_metrics" ? { from: report.from, to: report.to, computed_at: report.computed_at } : {}),
      entries: [],
    };
  }
  let size = bytes(overview);
  if (size > META_OVERVIEW_MAX_BYTES) throw new Error(`meta overview: its manifest and fixed fields are ${size} bytes, over ${META_OVERVIEW_MAX_BYTES}`);
  for (const [name, all] of candidates) {
    const preview = overview.previews[name]!;
    for (const entry of all) {
      const added = bytes(entry) + (preview.entries.length ? 1 : 0);
      if (size + added > META_OVERVIEW_MAX_BYTES) continue;
      preview.entries.push(entry);
      size += added;
    }
    preview.shown = preview.entries.length;
    preview.complete = preview.shown === preview.total;
  }
  return overview;
}

/** Every canonical field as pretty-printed JSON under `evidenceDir`: an array by element, any other value whole. */
export async function writeMetaEvidence(canonical: Rec, evidenceDir: string): Promise<void> {
  const input = asJson(canonical);
  await rm(evidenceDir, { recursive: true, force: true });
  await mkdir(evidenceDir, { recursive: true });
  for (const entry of manifestOf(input, evidenceDir)) {
    const value = input[entry.field];
    if (entry.type === "value") await writeFile(entry.path, JSON.stringify(value, null, 2));
    else {
      await mkdir(entry.directory);
      for (const [i, element] of (value as unknown[]).entries()) await writeFile(join(entry.directory, `${i}.json`), JSON.stringify(element, null, 2));
    }
  }
}

/** Writes the evidence of the run in `runDirectory` and returns its overview as the compact JSON the prompt carries. */
export async function prepareMetaOverview(canonical: unknown, runDirectory: string, canonicalPath: string): Promise<string> {
  if (typeof canonical !== "object" || canonical === null || Array.isArray(canonical)) throw new Error("meta overview: the run has no canonical reflection input");
  const evidenceDir = join(runDirectory, "evidence");
  const overview = buildMetaOverview(canonical as Rec, evidenceDir, canonicalPath);
  await writeMetaEvidence(canonical as Rec, evidenceDir);
  return JSON.stringify(overview);
}
