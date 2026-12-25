// The decisions and the two documents of the plan command (spec 442 AC-6 to AC-9). Pure functions of the catalog, the
// policy, the parsed report, the named roots and the time; no file is touched. A plan authorizes no copy.
import { rulesOf, type Catalog, type Dataset } from "./catalog.ts";
import { conform, type ConformProblem, type Policy } from "./policy.ts";

export interface Row { root: number; state: string; complete: boolean; files: number | null; bytes: number | null }
export interface ReportRoot { index: number; kind: string; unclassifiedEntries: number; rows: Array<{ id: string } & Omit<Row, "root">> }
export interface Report { observedMs: number; hostLabel: string; roots: ReportRoot[] }
export interface NamedRoot { kind: string; path: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isInteger(v) && v >= 0);

/** The report as the command reads it: exactly the keys AC-5 names, or null. */
export function parseReport(raw: unknown, catalogVersion: number): Report | null {
  if (!isObj(raw) || raw.format !== "panelator-recovery-inventory" || raw.version !== 1 || raw.catalog_version !== catalogVersion) return null;
  if (typeof raw.observed_at !== "string" || typeof raw.host_label !== "string" || !Array.isArray(raw.roots) || !Array.isArray(raw.not_scanned)) return null;
  const observedMs = Date.parse(raw.observed_at);
  if (!Number.isFinite(observedMs) || !/^\d{4}-/.test(new Date(observedMs).toISOString())) return null;
  const roots: ReportRoot[] = [];
  for (let i = 0; i < raw.roots.length; i++) {
    const r: unknown = raw.roots[i];
    if (!isObj(r) || r.index !== i || typeof r.kind !== "string" || typeof r.status !== "string") return null;
    const u = r.unclassified;
    if (!isObj(u) || typeof u.entries !== "number" || !Number.isInteger(u.entries) || u.entries < 0) return null;
    if (!Array.isArray(r.datasets)) return null;
    const rows: ReportRoot["rows"] = [];
    for (const d of r.datasets as unknown[]) {
      if (!isObj(d) || typeof d.id !== "string" || typeof d.state !== "string" || typeof d.complete !== "boolean" || !count(d.files) || !count(d.bytes)) return null;
      rows.push({ id: d.id, state: d.state, complete: d.complete, files: d.files, bytes: d.bytes });
    }
    roots.push({ index: i, kind: r.kind, unclassifiedEntries: u.entries, rows });
  }
  return { observedMs, hostLabel: raw.host_label, roots };
}

export const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;

export type EvidenceStatus = "fresh" | "stale" | "future";
export function evidence(report: Report, policy: Policy, now: Date): { age_s: number; status: EvidenceStatus } {
  const diff = now.getTime() - report.observedMs;
  const age_s = diff <= 0 ? 0 : Math.floor(diff / 1000);
  const status: EvidenceStatus = -diff > policy.evidence.max_future_s * 1000 ? "future" : age_s > policy.evidence.max_age_s ? "stale" : "fresh";
  return { age_s, status };
}

export type Decision = "capture" | "deny" | "exclude" | "absent";
export interface DatasetDecision { id: string; decision: Decision; reasons: string[]; problems: string[]; row: Row | null }
export interface DeniedInput { code: string; root: number; count: number }
export interface Decided {
  evidence: { age_s: number; status: EvidenceStatus };
  datasets: DatasetDecision[];
  denied_inputs: DeniedInput[];
  problems: ConformProblem[];
  ready: boolean;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const SUPPORTED = ["not-present", "local-copy-only", "denied", "unknown"];

export function decide(catalog: Catalog, policy: Policy, report: Report, now: Date): Decided {
  const ev = evidence(report, policy, now);
  const problems = conform(catalog, policy);
  const rows = new Map<string, Row[]>();
  const denied_inputs: DeniedInput[] = [];
  for (const r of report.roots) {
    const known = new Set(rulesOf(catalog, r.kind).map((x) => x.dataset.id));
    let unknown = 0;
    for (const row of r.rows) {
      if (!known.has(row.id)) { unknown++; continue; }
      const list = rows.get(row.id) ?? [];
      list.push({ root: r.index, state: row.state, complete: row.complete, files: row.files, bytes: row.bytes });
      rows.set(row.id, list);
    }
    if (unknown > 0) denied_inputs.push({ code: "unknown-dataset", root: r.index, count: unknown });
    if (r.unclassifiedEntries > 0) denied_inputs.push({ code: "unclassified-entries", root: r.index, count: r.unclassifiedEntries });
  }
  denied_inputs.sort((a, b) => a.root - b.root || cmp(a.code, b.code));
  const datasets: DatasetDecision[] = [...catalog.datasets].sort((a, b) => cmp(a.id, b.id)).map((d: Dataset) => {
    const own = [...new Set(problems.filter((p) => p.dataset === d.id).map((p) => p.code))].sort(cmp);
    const out = (decision: Decision, reasons: string[], row: Row | null = null): DatasetDecision => ({ id: d.id, decision, reasons: [...reasons].sort(cmp), problems: own, row });
    if (own.length > 0) return out("deny", ["nonconforming"]);
    if (d.treatment === "exclude") return out("exclude", [d.exclusion!]);
    const mine = rows.get(d.id) ?? [];
    const reasons: string[] = [];
    if (ev.status === "stale") reasons.push("stale-evidence");
    if (ev.status === "future") reasons.push("evidence-from-future");
    if (mine.length === 0) reasons.push("no-evidence");
    if (mine.some((r) => !SUPPORTED.includes(r.state))) reasons.push("state-unsupported");
    if (mine.some((r) => r.state === "denied")) reasons.push("state-denied");
    if (mine.some((r) => r.state === "unknown")) reasons.push("state-unknown");
    if (mine.filter((r) => r.state !== "not-present").length > 1) reasons.push("conflicting-roots");
    if (mine.some((r) => r.state === "local-copy-only" && (!r.complete || r.files === null || r.bytes === null))) reasons.push("evidence-incomplete");
    if (reasons.length > 0) return out("deny", reasons);
    if (mine.every((r) => r.state === "not-present")) return out("absent", []);
    return out("capture", [], mine.find((r) => r.state === "local-copy-only")!);
  });
  const ready = !datasets.some((d) => d.decision === "deny") && denied_inputs.length === 0;
  return { evidence: ev, datasets, denied_inputs, problems, ready };
}

const joinPath = (root: string, rule: string): string => (rule === "." ? root : `${root}/${rule}`);
const isPrefix = (pre: string[], full: string[]): boolean => pre.length <= full.length && pre.every((s, i) => s === full[i]);
const byRpo = (policy: Policy): Array<[string, Policy["priorities"][string]]> =>
  Object.entries(policy.priorities).sort((a, b) => a[1].rpo_s - b[1].rpo_s || cmp(a[0], b[0]));

interface Inputs { catalog: Catalog; policy: Policy; report: Report; roots: NamedRoot[]; now: Date }

export function buildPlan(inp: Inputs): Record<string, unknown> {
  const { catalog, policy, report, roots, now } = inp;
  const decided = decide(catalog, policy, report, now);
  const byId = new Map(catalog.datasets.map((d) => [d.id, d]));
  const rpo = (d: Dataset): number => policy.priorities[d.priority!]!.rpo_s;
  const captured = decided.datasets.filter((x) => x.decision === "capture").map((x) => ({ x, d: byId.get(x.id)! }))
    .sort((a, b) => rpo(a.d) - rpo(b.d) || cmp(a.d.id, b.d.id));
  const captures = captured.map(({ x, d }) => {
    const row = x.row!;
    const root = roots[row.root]!;
    const rules = rulesOf(catalog, root.kind);
    const mine = d.match.filter((m) => m.root === root.kind);
    const mineSeg = mine.map((m) => (m.path === "." ? [] : m.path.split("/")));
    const excludes = [...new Set(rules.filter((r) => r.dataset.id !== d.id && mineSeg.some((s) => s.length < r.segments.length && isPrefix(s, r.segments))).map((r) => joinPath(root.path, r.path)))].sort(cmp);
    const c = policy.snapshots[d.snapshot!]!;
    const ret = policy.retention[d.retention!]!;
    return {
      dataset: d.id, root: row.root, sources: mine.map((m) => joinPath(root.path, m.path)), excludes, privacy: d.privacy, priority: d.priority,
      rpo_s: policy.priorities[d.priority!]!.rpo_s, rto_s: policy.priorities[d.priority!]!.rto_s, frequency: d.frequency,
      interval_s: policy.frequencies[d.frequency!]!.interval_s,
      retention: { model: d.retention, hourly: ret.hourly, daily: ret.daily, weekly: ret.weekly, monthly: ret.monthly, keep_last_usable: ret.keep_last_usable },
      snapshot: d.snapshot, contract: { source: c.source, consistency: c.consistency, incomplete_tail: c.incomplete_tail, manifest: [...c.manifest] },
      depends_on: [...d.depends_on], unique_work: d.unique_work, files: row.files, bytes: row.bytes,
    };
  });
  return {
    format: "panelator-recovery-capture-plan", version: 1, authorizes: "nothing", policy_version: policy.version, catalog_version: catalog.version,
    generated_at: iso(now.getTime()),
    evidence: { observed_at: iso(report.observedMs), age_s: decided.evidence.age_s, status: decided.evidence.status, host_label: report.hostLabel },
    roots: roots.map((r, index) => ({ index, kind: r.kind, path: r.path })),
    targets: byRpo(policy).map(([priority, p]) => ({ priority, rpo_s: p.rpo_s, rto_s: p.rto_s })),
    datasets: decided.datasets.map((x) => ({ id: x.id, decision: x.decision, reasons: x.reasons, problems: x.problems })),
    captures, denied_inputs: decided.denied_inputs, ready: decided.ready,
  };
}

export const REASON_CODES = [
  "nonconforming", "stale-evidence", "evidence-from-future", "no-evidence", "state-unsupported", "state-denied", "state-unknown", "conflicting-roots", "evidence-incomplete",
] as const;
export const DENIED_INPUT_CODES = ["unknown-dataset", "unclassified-entries"] as const;
export const SUMMARY_KEYS = [
  "format", "version", "authorizes", "policy_version", "catalog_version", "generated_at", "evidence", "observed_at", "age_s", "status", "targets", "priority",
  "rpo_s", "rto_s", "classes", "class", "datasets", "capture", "deny", "absent", "exclude", "bytes", "reasons", "code", "count", "ready",
] as const;
export const SUMMARY_VOCABULARY = {
  strings: [
    "nothing", "panelator-recovery-policy-summary", "critical", "standard", "undecided", "unclassified", "excluded", "fresh", "stale", "future",
    ...REASON_CODES, ...DENIED_INPUT_CODES,
  ] as string[],
  time: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
};

export function summarize(inp: Inputs): Record<string, unknown> {
  const { catalog, policy, report, now } = inp;
  const decided = decide(catalog, policy, report, now);
  const byId = new Map(catalog.datasets.map((d) => [d.id, d]));
  const prios = byRpo(policy);
  const classes = [...prios.map(([n]) => n), "unclassified", "excluded"].map((name) => ({ class: name, datasets: 0, capture: 0, deny: 0, absent: 0, exclude: 0, bytes: 0 }));
  const reasonCount = new Map<string, number>();
  for (const x of decided.datasets) {
    const d = byId.get(x.id)!;
    const cls = d.treatment === "exclude" ? "excluded" : d.priority !== undefined && Object.hasOwn(policy.priorities, d.priority) ? d.priority : "unclassified";
    const row = classes.find((c) => c.class === cls)!;
    row.datasets++;
    row[x.decision]++;
    if (x.decision === "capture") row.bytes += x.row!.bytes!;
    if (x.decision === "deny") for (const r of x.reasons) reasonCount.set(r, (reasonCount.get(r) ?? 0) + 1);
  }
  for (const di of decided.denied_inputs) reasonCount.set(di.code, (reasonCount.get(di.code) ?? 0) + 1);
  return {
    format: "panelator-recovery-policy-summary", version: 1, authorizes: "nothing", policy_version: policy.version, catalog_version: catalog.version,
    generated_at: iso(now.getTime()),
    evidence: { observed_at: iso(report.observedMs), age_s: decided.evidence.age_s, status: decided.evidence.status },
    targets: prios.map(([priority, p]) => ({ priority, rpo_s: p.rpo_s, rto_s: p.rto_s })),
    classes,
    reasons: [...reasonCount.entries()].sort((a, b) => cmp(a[0], b[0])).map(([code, count]) => ({ code, count })),
    ready: decided.ready,
  };
}
