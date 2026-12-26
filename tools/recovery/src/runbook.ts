// The runbook's checks and renderers (spec 483 AC-3 to AC-7, AC-18). Pure: this file reads no file, clock or
// environment, and its texts name no secret, host, account or path.
import type { Catalog, Dataset } from "./catalog.ts";
import { checklistOrder, renderChecklist, type Custody } from "./custody-register.ts";
import type { Policy } from "./policy.ts";
import { APPROVAL_PHRASE, NOT_FOLLOWING_PHRASE, type Options } from "./s3-options.ts";
import type { Runbook } from "./runbook-steps.ts";

export interface RunbookProblem { code: string; subject: string }
export interface Pin { version: string; asset_sha256: string; binary_sha256: string }

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const ID = /^[a-z][a-z0-9-]{0,47}$/;
const WIDTH = 100;

/** The stage a protected dataset belongs to. */
export function stageOfDataset(d: Dataset): string {
  if (d.match.some((m) => m.root === "scheduler-state")) return "layout-scheduler";
  if (d.id === "git-repository" || d.id === "github-hosting-metadata") return "restore-source";
  return "restore-evidence";
}

export function checkRunbook(runbook: Runbook, catalog: Catalog, register: Custody, options: Options): RunbookProblem[] {
  const out: RunbookProblem[] = [];
  const add = (code: string, subject: string): void => { out.push({ code, subject }); };
  const byId = new Map(catalog.datasets.map((d) => [d.id, d]));
  const placed = new Map<string, string[]>();
  for (const s of runbook.stages) for (const id of s.places) placed.set(id, [...(placed.get(id) ?? []), s.id]);
  for (const [id, where] of placed) {
    const d = byId.get(id);
    if (where.length > 1) add("dataset-twice", id);
    if (d === undefined) { add("dataset-unknown", id); continue; }
    if (d.treatment !== "protect") { add("dataset-not-protected", id); continue; }
    if (where.some((w) => w !== stageOfDataset(d))) add("dataset-wrong-stage", id);
  }
  for (const d of catalog.datasets) if (d.treatment === "protect" && !placed.has(d.id)) add("dataset-unplaced", d.id);

  const recover = register.classes.filter((c) => c.method === "recover").map((c) => c.id);
  const prereqIds = new Set(runbook.prerequisites.map((p) => p.id));
  const access = runbook.stages.find((s) => s.id === "recover-access");
  const named = new Set<string>();
  for (const p of runbook.prerequisites) {
    if (p.kind !== "holding") continue;
    if (p.class === undefined || !recover.includes(p.class)) { add("class-unknown", p.class ?? p.id); continue; }
    if (access?.needs.includes(p.id)) named.add(p.class);
  }
  for (const c of recover) if (!named.has(c)) add("class-unnamed", c);

  const counts = new Map<string, number>();
  for (const t of runbook.activation.topics) for (const id of t.preflight) counts.set(id, (counts.get(id) ?? 0) + 1);
  const known = new Set(options.preflight.map((p) => p.id));
  for (const id of known) {
    const n = counts.get(id) ?? 0;
    if (n === 0) add("preflight-untopiced", id);
    if (n > 1) add("preflight-twice", id);
  }
  for (const id of counts.keys()) if (!known.has(id)) add("preflight-unknown", id);

  for (const s of runbook.stages) for (const n of s.needs) if (!prereqIds.has(n)) add("need-unknown", `${s.id}.${n}`);

  const ids = (scope: string, list: string[]): void => {
    const seen = new Set<string>();
    for (const id of list) {
      if (!ID.test(id)) add("id-invalid", `${scope}.${id}`);
      if (seen.has(id)) add("id-twice", `${scope}.${id}`);
      seen.add(id);
    }
  };
  ids("prerequisites", runbook.prerequisites.map((p) => p.id));
  ids("stages", runbook.stages.map((s) => s.id));
  ids("topics", runbook.activation.topics.map((t) => t.id));
  ids("acts", runbook.activation.acts.map((a) => a.id));
  for (const s of runbook.stages) { ids(`${s.id}.steps`, s.steps.map((x) => x.id)); ids(`${s.id}.rollback`, s.rollback.map((x) => x.id)); }
  return out.sort((a, b) => cmp(a.code, b.code) || cmp(a.subject, b.subject));
}

export const COVERAGE_CLASSES = [
  "restored-verified", "restored-unverified", "planned-not-in-point", "rebuilt", "disposable", "reissued", "independent-recovery", "out-of-scope",
] as const;
export type CoverageClass = (typeof COVERAGE_CLASSES)[number];
export interface CoverageRow { id: string; class: CoverageClass }

const EXCLUSION_CLASS: Record<string, CoverageClass> = {
  rebuildable: "rebuilt", disposable: "disposable", "secret-reissue": "reissued", "secret-independent-recovery": "independent-recovery", "out-of-scope": "out-of-scope",
};

export const COVERAGE_SENTENCES: Record<CoverageClass, string> = {
  "restored-verified": "Restored and checked: the data is back as the recovery point held it.",
  "restored-unverified": "Restored but not checked: treat the data as unconfirmed until it is.",
  "planned-not-in-point": "Planned for capture but not in the recovery point: it exists on the laptop alone until activation.",
  rebuilt: "Rebuilt from other data after the recovery: nothing is restored.",
  disposable: "Disposable: lost on purpose, and nothing is needed back.",
  reissued: "A secret issued again after the recovery, never restored.",
  "independent-recovery": "Recovered from its own holding outside the archive, not by this restore.",
  "out-of-scope": "Outside this system's recovery: nothing here protects it.",
};

export function recoveryCoverage(catalog: Catalog, restored: readonly string[], verified: readonly string[]): CoverageRow[] {
  const byId = new Map(catalog.datasets.map((d) => [d.id, d]));
  for (const id of [...restored, ...verified]) {
    const d = byId.get(id);
    if (d === undefined) throw new Error("dataset-unknown");
    if (d.treatment !== "protect") throw new Error("dataset-not-protected");
  }
  const got = new Set(restored);
  const ok = new Set(verified);
  return catalog.datasets.map((d): CoverageRow => {
    if (d.treatment !== "protect") return { id: d.id, class: EXCLUSION_CLASS[d.exclusion ?? ""] ?? "out-of-scope" };
    if (!got.has(d.id)) return { id: d.id, class: "planned-not-in-point" };
    return { id: d.id, class: ok.has(d.id) ? "restored-verified" : "restored-unverified" };
  });
}

export interface HoldingsStatement { evidence: "synthetic"; holdings: Record<string, number> }
export interface HoldingRow { class: string; required: number; state: "unknown" | "missing" | "short" | "test" }
export type HoldingResult = { ok: true; rows: HoldingRow[] } | { ok: false; code: string };

export function holdingGaps(register: Custody, statement: unknown): HoldingResult {
  const recover = register.classes.filter((c) => c.method === "recover");
  let have: Record<string, number> | null = null;
  if (statement !== null && statement !== undefined) {
    const s = statement as { evidence?: unknown; holdings?: unknown };
    if (typeof s !== "object" || s.evidence !== "synthetic") return { ok: false, code: "evidence-invalid" };
    if (typeof s.holdings !== "object" || s.holdings === null || Array.isArray(s.holdings)) return { ok: false, code: "holdings-invalid" };
    have = s.holdings as Record<string, number>;
    for (const [k, n] of Object.entries(have)) {
      if (!recover.some((c) => c.id === k)) return { ok: false, code: "class-unknown" };
      if (!Number.isInteger(n) || n < 0) return { ok: false, code: "count-invalid" };
    }
  }
  const rows = recover.map((c): HoldingRow => {
    const required = c.copies ?? 1;
    const n = have !== null && Object.hasOwn(have, c.id) ? have[c.id]! : null;
    const state = n === null ? "unknown" : n === 0 ? "missing" : n < required ? "short" : "test";
    return { class: c.id, required, state };
  });
  return { ok: true, rows };
}

function wrap(text: string, first: string, rest: string = first): string[] {
  const out: string[] = [];
  let line = first;
  let empty = true;
  for (const w of text.split(" ")) {
    if (!empty && line.length + 1 + w.length > WIDTH) { out.push(line); line = rest; empty = true; }
    line += (empty ? "" : " ") + w;
    empty = false;
  }
  out.push(line);
  return out;
}

export const SENTENCES = {
  nothingEnabled: "Nothing is enabled. This text records nothing and approves nothing.",
  noCapture: "No capture is enabled, so no recovery point exists. Every dataset listed below as planned-not-in-point exists on the laptop alone until an activation the maintainer approves.",
  noSecret: "This text holds no secret. Keep a copy outside the laptop, the delivery AWS account and the archive, with each key holding.",
  synthetic: "The rehearsal behind this text used synthetic data only. No restore on live data has been run.",
  targets: "These are targets, not guarantees.",
  unprotected: "UNPROTECTED: nothing in a recovery point holds these datasets.",
  limitTime: "Only a separately approved rehearsal on live data is evidence for the recovery time target.",
  limitKeys: "No holding of a key is recorded here, and an unknown holding is not a healthy one.",
  limitRelease: "Only the operator releases the hold. Nothing is replayed from the snapshot.",
} as const;

export function renderRunbook(runbook: Runbook, catalog: Catalog, register: Custody, policy: Policy, pin: Pin): string {
  const L: string[] = [];
  const crit = policy.priorities["critical"]!;
  L.push("REPLACEMENT-LAPTOP RECOVERY RUNBOOK", "");
  L.push(...wrap(SENTENCES.nothingEnabled, ""));
  L.push(...wrap(SENTENCES.noSecret, ""));
  L.push(...wrap(SENTENCES.synthetic, ""));
  L.push("");
  L.push(`Versions: catalog ${catalog.version}, custody ${register.version}, policy ${policy.version}, runbook ${runbook.version}.`);
  L.push(`Restic ${pin.version}; binary sha256:`, `  ${pin.binary_sha256}`);
  L.push(...wrap(`Critical priority targets: rpo_s ${crit.rpo_s}, rto_s ${crit.rto_s ?? "none"}. ${SENTENCES.targets}`, ""));
  L.push("", "== PREREQUISITES ==", "");
  for (const p of runbook.prerequisites) {
    L.push(...wrap(`[${p.kind}] ${p.text}`, `- ${p.id}: `, "    "));
    if (p.id === "document-offline-kit") L.push(`    asset sha256: ${pin.asset_sha256}`);
  }
  L.push("", "== CHECKLIST OF KEY CUSTODY ==", "");
  L.push(...renderChecklist(register).split("\n"));
  L.push("== STAGES ==", "");
  const reissue = checklistOrder(register).filter((c) => c.method === "reissue");
  runbook.stages.forEach((s, i) => {
    L.push(`-- Stage ${i + 1} of ${runbook.stages.length}: ${s.id} - ${s.title} --`);
    if (s.operator_only) L.push("Operator only: no tool and no test acts here.");
    L.push(...wrap(`needs: ${s.needs.length ? s.needs.join(", ") : "none"}`, "", "  "));
    if (s.places.length) L.push(...wrap(`places: ${s.places.join(", ")}`, "", "  "));
    L.push("steps:");
    s.steps.forEach((x, j) => L.push(...wrap(x.text, `  ${j + 1}. `, "     ")));
    if (s.id === "reissue-secrets") {
      L.push("  classes to issue again, in checklist order:");
      for (const c of reissue) L.push(...wrap(c.holds, `    - ${c.id}: `, "      "));
    }
    L.push(...wrap(`gate: ${s.gate}`, "", "  "));
    L.push("rollback:");
    s.rollback.forEach((x, j) => L.push(...wrap(x.text, `  ${j + 1}. `, "     ")));
    L.push("");
  });
  L.push("== WHAT YOU HAVE AFTER A RECOVERY, WITH NO RECOVERY POINT ==", "");
  L.push(...wrap(SENTENCES.noCapture, ""));
  L.push("");
  const rows = recoveryCoverage(catalog, [], []);
  const section = (c: CoverageClass): void => {
    const ids = rows.filter((r) => r.class === c).map((r) => r.id);
    if (ids.length === 0) return;
    L.push(`class: ${c}`);
    L.push(...wrap(COVERAGE_SENTENCES[c], "  "));
    L.push(...wrap(`datasets: ${ids.join(", ")}`, "  ", "    "));
  };
  for (const c of COVERAGE_CLASSES) if (c !== "planned-not-in-point" && c !== "out-of-scope") section(c);
  L.push("", SENTENCES.unprotected);
  section("planned-not-in-point");
  section("out-of-scope");
  L.push("", "== LIMITS ==", "");
  for (const s of [SENTENCES.nothingEnabled, SENTENCES.noSecret, SENTENCES.synthetic, SENTENCES.limitTime, SENTENCES.limitKeys, SENTENCES.limitRelease]) L.push(...wrap(s, "- ", "  "));
  return L.join("\n") + "\n";
}

export const ACTIVATION_SENTENCES = {
  nothingEnabled: "Nothing is enabled. This brief approves nothing and resolves nothing.",
  actNeeds: `Each act needs ${APPROVAL_PHRASE}.`,
  notConsent: "The inventory is not consent to copy.",
  noAllowance: "A planning target is no spending allowance.",
  syntheticFigures: "The estimate so far rests on synthetic figures.",
  rehearsalNot: "The synthetic rehearsal of spec 483 is not that evidence.",
} as const;

export function renderActivation(runbook: Runbook, options: Options, register: Custody): string {
  const L: string[] = [];
  L.push("ACTIVATION BRIEF", "");
  L.push(...wrap(ACTIVATION_SENTENCES.nothingEnabled, ""));
  L.push(...wrap(`An approval is only ${APPROVAL_PHRASE}, and it never follows ${NOT_FOLLOWING_PHRASE}.`, ""));
  L.push(...wrap(`${ACTIVATION_SENTENCES.noAllowance} ${ACTIVATION_SENTENCES.syntheticFigures}`, ""));
  const items = new Map(options.preflight.map((p) => [p.id, p]));
  for (const t of runbook.activation.topics) {
    L.push("", `== TOPIC: ${t.id} - ${t.title} ==`, "");
    for (const id of t.preflight) {
      const p = items.get(id);
      if (p === undefined) continue;
      L.push(`- ${p.id} [unresolved] approver: ${p.approver}`);
      L.push(...wrap(`asks: ${p.asks}`, "    ", "      "));
      L.push(...wrap(`evidence: ${p.evidence}`, "    ", "      "));
    }
    if (t.id === "region") {
      L.push("", "  nothing chosen:");
      L.push(...wrap(`candidate regions: ${Object.keys(options.regions).join(", ")}`, "    ", "      "));
      L.push(...wrap(`protection values: ${Object.keys(options.protection).join(", ")}`, "    ", "      "));
      L.push(...wrap(`copy values: ${Object.keys(options.copy).join(", ")}`, "    ", "      "));
    }
    if (t.id === "rehearsal") L.push(...wrap(ACTIVATION_SENTENCES.rehearsalNot, "  "));
  }
  L.push("", "== KEY HOLDINGS, NO STATEMENT ==", "");
  const g = holdingGaps(register, null);
  if (g.ok) for (const r of g.rows) L.push(`- ${r.class}: required ${r.required}, state ${r.state}`);
  L.push("", "== SEPARATE ACTS ==", "");
  L.push(...wrap(`${ACTIVATION_SENTENCES.actNeeds} ${ACTIVATION_SENTENCES.notConsent}`, ""));
  runbook.activation.acts.forEach((a, i) => {
    L.push(...wrap(`${a.title}. Needs the maintainer's explicit answer.`, `${i + 1}. `, "   "));
  });
  return L.join("\n") + "\n";
}
