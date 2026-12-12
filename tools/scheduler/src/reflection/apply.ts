import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openIndex } from "../events/index.ts";
import { createIssueRecorded } from "../events/filed.ts";
import { record } from "../events/store.ts";
import type { Config } from "../config.ts";
import type { GitHubClient } from "../github/client.ts";
import { neutraliseMarkers } from "../github/markers.ts";
import type { StatePaths } from "../state/paths.ts";
import type { IssueData, StandingDefinition } from "../types.ts";

export interface PlanItem { title: string; body: string; class: string; kind: string; existing_issue?: number }
export interface ReflectionPlan {
  title: string; summary: string; observations: { what: string; evidence: string }[]; items: PlanItem[];
  metrics_note: string; open_questions_note: string; deferred: { title: string; why: string }[];
}
export interface ReflectionResult { summary: string; actions?: { kind: string; args: Record<string, unknown>; why: string }[]; findings?: unknown[]; plan: ReflectionPlan }
export interface PlanInput { open_questions: { issue: number | null; stage: string; sent_at: string; question: string }[] }

/**
 * The only GitHub operations a reflection's apply may call (spec 028 AC-8, amended by spec 223 AC-7):
 * `addLabels` only with the configured bottleneck label, only by the bottleneck step.
 */
export type ApplyGitHub = Pick<GitHubClient, "createIssue" | "comment" | "listComments" | "closeIssue" | "setIssueBody" | "searchOpenIssuesByMarker" | "issue" | "listOpenIssuesByLabel" | "labelEvents" | "addLabels">;
export interface ApplyDeps {
  paths: StatePaths;
  gh: ApplyGitHub;
  botLogin: string;
  /** The class labels of `agents/scheduler.yaml`. */
  classes: string[];
  /** `reflection_max_issues`. */
  maxIssues: number;
  /** Spec 223 AC-3: the bottleneck label and `reflection_bottleneck.max_open`; null when the agent is not listed or the cap is 0. */
  bottleneck: { label: string; maxOpen: number } | null;
  now: () => Date;
  log: (entry: Record<string, unknown>) => void;
  /**
   * Applies the result's `actions` and `findings` as spec 008 AC-5 does and returns one line per action for the plan.
   * Called at most once per plan key: a retry reads the lines back from the plan file.
   */
  applyDirect: () => Promise<string[]>;
}
export interface ApplyOutcome { planIssue: number; filed: number[]; deferred: { title: string; why: string }[] }

const PREFIX = "<!-- panelator-reflection:";
export const planMarker = (key: string) => `${PREFIX}${key}:plan -->`;
export const itemMarker = (key: string, i: number) => `${PREFIX}${key}:${i} -->`;
export const commentMarker = (key: string, i: number) => `${PREFIX}${key}:comment:${i} -->`;
const short = (agent: string) => agent.replace(/-reflection$/, "");
const MIN_BODY = 200;
const n = neutraliseMarkers;

interface Linked { index: number; title: string; kind: string; issue: number; existing: boolean; charter: boolean; earlier?: boolean }
type Ranking = Map<number, { ahead: true } | { ahead: false; reason: string }>;
const BOTTLENECK = "bottleneck";
const ABANDONED = "abandoned";

/** Spec 028 AC-6 to AC-9: the plan file, the plan issue and its rewrite, the item issues, the predecessor's close, `reflection.plan`. */
export async function applyReflectionResult(d: ApplyDeps, a: { def: StandingDefinition; result: ReflectionResult; planKey: string; runId: string; input: PlanInput }): Promise<ApplyOutcome> {
  const { def, result, planKey, runId, input } = a;
  const plan = result.plan;
  const at = d.now();

  // 1. The plan file; what an earlier attempt applied directly is kept.
  const dir = join(d.paths.reflections, def.name);
  const file = join(dir, `${planKey}.json`);
  await mkdir(dir, { recursive: true });
  const prior = await readFile(file, "utf8").then((t) => JSON.parse(t) as { applied?: string[] }).catch(() => null);
  const save = async (extra: Record<string, unknown>) => { await writeFile(`${file}.tmp`, JSON.stringify({ plan_key: planKey, agent: def.name, at: at.toISOString(), plan, ...extra }, null, 2)); await rename(`${file}.tmp`, file); };
  await save(prior?.applied ? { applied: prior.applied } : {});

  // 2. The plan issue: found by its marker (as the App wrote it) or created. Its body is complete only after step 4.
  const open = await d.gh.searchOpenIssuesByMarker(`${PREFIX}${planKey}:`);
  const mine = (marker: string) => open.find((i) => i.author === d.botLogin && i.body.includes(marker));
  const labels = ["reflection", `reflection:${short(def.name)}`];
  const title = `${short(def.name).replace(/^./, (c) => c.toUpperCase())} plan ${at.toISOString().slice(0, 10)}`;
  const direct = prior?.applied ?? null;
  const render = (linked: Linked[] | null, deferred: { title: string; why: string }[], actions: string[], ranking: Ranking | null = null) => {
    const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : "None.");
    const items = linked === null
      ? plan.items.map((i) => `${n(i.title)} (${i.kind})`)
      : linked.map((l) => `#${l.issue} ${n(l.title)} (${l.kind}${l.existing ? ", existing issue" : ""}${l.earlier ? ", from an earlier attempt" : ""}${rankText(l, ranking)})${l.charter ? " — charter change: needs the maintainer" : ""}`);
    return [
      n(plan.summary), "",
      "## Observations", list(plan.observations.map((o) => `${n(o.what)} (${n(o.evidence)})`)), "",
      "## Metrics", n(plan.metrics_note) || "None.", "",
      "## Open questions", input.open_questions.length ? input.open_questions.map((q) => `- #${q.issue} (${q.stage}, sent ${q.sent_at}): ${n(q.question)}`).join("\n") : "None.", "", n(plan.open_questions_note), "",
      "## Items", plan.items.length || linked?.length ? list(items) : "This plan has no items.", "",
      "## Direct actions applied", list(actions.map(n)), "",
      "## Deferred", list(deferred.map((x) => `${n(x.title)}: ${n(x.why)}`)), "",
      planMarker(planKey),
    ].join("\n");
  };
  let planIssue = mine(planMarker(planKey))?.number;
  planIssue ??= await createIssueRecorded(d.gh, d.paths, { title, body: render(null, plan.deferred, direct ?? []), labels, by: d.botLogin, class: "reflection", marker: planMarker(planKey) });

  // 3. The items. The bound counts the items of this plan key that exist on GitHub, found or created.
  const linked: Linked[] = [];
  const created = new Set<number>();
  const deferred = plan.deferred.map((x) => ({ ...x }));
  const itemPrefix = `${PREFIX}${planKey}:`;
  // The index of the first item marker of this plan key in a body, if it has one.
  const itemIndex = (body: string) => body.split(itemPrefix).slice(1).map((s) => /^(\d+) -->/.exec(s)?.[1]).find((x) => x !== undefined);
  const itemIssues = open.filter((i) => i.author === d.botLogin && itemIndex(i.body) !== undefined);
  let existing = new Set(itemIssues.map((i) => i.number)).size;
  for (const [index, item] of plan.items.entries()) {
    const defer = (why: string) => deferred.push({ title: item.title, why });
    const charter = /docs\/charter\.md/.test(`${item.title}\n${item.body}`);
    if (item.existing_issue !== undefined) {
      const marker = commentMarker(planKey, index);
      const comments = await d.gh.listComments(item.existing_issue);
      if (!comments.some((c) => c.author === d.botLogin && c.body.includes(marker))) await d.gh.comment(item.existing_issue, `${n(`${title} (#${planIssue}) points here: ${item.title}`)}\n\n${marker}`);
      linked.push({ index, title: item.title, kind: item.kind, issue: item.existing_issue, existing: true, charter });
      continue;
    }
    if (!d.classes.includes(item.class)) { defer(`class ${item.class} is not a class label`); continue; }
    if (item.body.length < MIN_BODY) { defer(`body is under ${MIN_BODY} characters`); continue; }
    if (item.kind === "metric_change" && !/^##\s+Rationale\b/m.test(item.body)) { defer("a metric_change needs a ## Rationale section"); continue; }
    const marker = itemMarker(planKey, index);
    let number = mine(marker)?.number;
    if (number === undefined) {
      if (existing >= d.maxIssues) { defer("over the plan bound"); continue; }
      // The chain starts at the spec stage and the App is the author: an item cannot name a Spec: line (the filer does the same).
      const body = n(item.body.replace(/^[ \t]*Spec:.*$/gm, "").trim());
      number = await createIssueRecorded(d.gh, d.paths, { title: n(item.title), body: `Plan: #${planIssue}\nKind: ${item.kind}\n\n${body}\n\n${marker}`, labels: [item.class, "validated"], by: d.botLogin, class: item.class, marker });
      existing++;
      created.add(number);
    }
    linked.push({ index, title: item.title, kind: item.kind, issue: number, existing: false, charter });
  }
  // Item issues of an earlier attempt that this result did not look up are linked too (spec 184); they are left as they are.
  for (const i of itemIssues) {
    if (linked.some((l) => l.issue === i.number)) continue;
    const kind = n(/^Kind:[ \t]*(\S+)/m.exec(i.body)?.[1] ?? "other");
    linked.push({ index: Number(itemIndex(i.body)), title: i.title, kind, issue: i.number, existing: false, charter: /docs\/charter\.md/.test(`${i.title}\n${i.body}`), earlier: true });
  }
  linked.sort((x, y) => x.index - y.index);

  // The direct actions and findings, once per plan key, so the body can list what this run applied (design 6.1).
  const actions = direct ?? await d.applyDirect();
  if (!direct) await save({ applied: actions });

  // Spec 223 AC-3 to AC-5: the plan's first bottleneck items are labelled, up to the cap.
  const ranking = await rankBottlenecks(d, linked, created, open, def.name, planKey);

  // 4. The body from this attempt's result, linking every item found or created.
  await d.gh.setIssueBody(planIssue, render(linked, deferred, actions, ranking));

  // 5. The previous plan of this agent: the recorded number, closed only when open and authored by the App.
  const db = openIndex(d.paths, { readOnly: true });
  let previous: number | undefined, recorded: boolean;
  try {
    previous = (db.prepare("SELECT json_extract(payload, '$.plan_issue') AS n FROM events WHERE kind = 'reflection.plan' AND agent = ? AND json_extract(payload, '$.plan_key') != ? ORDER BY at DESC, rowid DESC LIMIT 1").get(def.name, planKey) as { n: number } | undefined)?.n;
    recorded = db.prepare("SELECT 1 AS x FROM events WHERE kind = 'reflection.plan' AND json_extract(payload, '$.plan_key') = ?").get(planKey) !== undefined;
  } finally { db.close(); }
  if (previous !== undefined && previous !== planIssue) {
    const old = await d.gh.issue(previous);
    if (old && old.state === "open" && old.author === d.botLogin) await d.gh.closeIssue(previous, `Superseded by #${planIssue}.`);
    else d.log({ kind: "reflection-predecessor-kept", agent: def.name, issue: previous, reason: !old ? "not found" : old.state !== "open" ? "not open" : "not authored by the App" });
  }

  // 6. `reflection.plan`, once per plan key.
  const filed = linked.filter((l) => !l.existing).map((l) => l.issue);
  if (!recorded) await record(d.paths, "reflection.plan", at, { plan, plan_key: planKey, plan_issue: planIssue, filed, deferred }, { agent: def.name, run_id: runId });
  return { planIssue, filed, deferred };
}

/** Spec 223 AC-3: the bottleneck step's deps for an agent, null when the agent is not listed or `max_open` is 0. */
export const bottleneckOf = (cfg: Pick<Config, "labels" | "reflection_bottleneck">, agent: string): ApplyDeps["bottleneck"] =>
  cfg.reflection_bottleneck.agents.includes(agent) && cfg.reflection_bottleneck.max_open > 0 ? { label: cfg.labels.bottleneck, maxOpen: cfg.reflection_bottleneck.max_open } : null;

const rankText = (l: Linked, ranking: Ranking | null) => {
  const r = l.kind === BOTTLENECK ? ranking?.get(l.issue) : undefined;
  return !r ? "" : r.ahead ? ", ranked ahead" : `, not ranked ahead: ${r.reason}`;
};

/**
 * Spec 223 AC-3, AC-4: goes through the linked items of kind bottleneck in index order and adds the bottleneck label
 * while fewer than `maxOpen` open issues not labelled abandoned carry it. Idempotent: a labelled issue is counted and kept.
 * Null when the agent does not label (the rendering is then unchanged).
 */
async function rankBottlenecks(d: ApplyDeps, linked: Linked[], created: Set<number>, open: IssueData[], agent: string, planKey: string): Promise<Ranking | null> {
  if (!d.bottleneck) return null;
  const ranking: Ranking = new Map();
  const items = linked.filter((l) => l.kind === BOTTLENECK);
  if (!items.length) return ranking;
  const { label, maxOpen } = d.bottleneck;
  const carrying = await d.gh.listOpenIssuesByLabel(label);
  const has = new Set(carrying.map((i) => i.number));
  let count = carrying.filter((i) => !i.labels.includes(ABANDONED)).length;
  const labelled: number[] = [], kept: number[] = [], skipped: { issue: number; reason: string }[] = [];
  for (const l of items) {
    if (ranking.has(l.issue)) continue;
    const skip = (reason: string) => { ranking.set(l.issue, { ahead: false, reason }); skipped.push({ issue: l.issue, reason }); };
    if (has.has(l.issue)) { ranking.set(l.issue, { ahead: true }); kept.push(l.issue); continue; }
    const held = created.has(l.issue) ? { state: "open", labels: [] as string[] } : open.find((i) => i.number === l.issue) ?? await d.gh.issue(l.issue);
    if (!held || held.state !== "open") { skip("not open"); continue; }
    if (held.labels.includes(ABANDONED)) { skip(ABANDONED); continue; }
    if (count >= maxOpen) { skip(`cap of ${maxOpen} reached`); continue; }
    if (!created.has(l.issue) && (await d.gh.labelEvents(l.issue)).some((e) => e.label === label && e.action === "unlabeled" && e.actor !== d.botLogin)) { skip("label removed by hand"); continue; }
    await d.gh.addLabels(l.issue, [label]);
    count++;
    ranking.set(l.issue, { ahead: true });
    labelled.push(l.issue);
  }
  d.log({ kind: "reflection-bottleneck", agent, plan_key: planKey, labelled, kept, skipped });
  return ranking;
}
