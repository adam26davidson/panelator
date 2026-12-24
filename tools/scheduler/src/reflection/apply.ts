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
 * The only GitHub operations a reflection's apply may call (spec 028 AC-8, amended by spec 223 AC-7 and spec 240 AC-8):
 * `addLabels` and `removeLabel` only with the applying agent's own ranking label, only by the ranking step.
 */
export type ApplyGitHub = Pick<GitHubClient, "createIssue" | "comment" | "listComments" | "closeIssue" | "setIssueBody" | "searchOpenIssuesByMarker" | "issue" | "listOpenIssuesByLabel" | "labelEvents" | "addLabels" | "removeLabel">;
export interface ApplyDeps {
  paths: StatePaths;
  gh: ApplyGitHub;
  botLogin: string;
  /** The class labels of `agents/scheduler.yaml`. */
  classes: string[];
  /** `reflection_max_issues`. */
  maxIssues: number;
  /** Spec 240 AC-3: the agent's ranking label, kinds, cap and hold; null when the agent has no entry or the cap is 0. */
  ranking: { label: string; kinds: string[]; maxOpen: number; holdDays: number } | null;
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
interface Ranking { items: Map<number, { ahead: true } | { ahead: false; reason: string }>; released: { issue: number; for: number }[] }
const IN_PROGRESS = "in-progress";
const ABANDONED = "abandoned";

/** Spec 028 AC-6 to AC-9: the plan file, the plan issue and its rewrite, the item issues, the predecessor's close, `reflection.plan`. */
export async function applyReflectionResult(d: ApplyDeps, a: { def: StandingDefinition; result: ReflectionResult; planKey: string; runId: string; input: PlanInput }): Promise<ApplyOutcome> {
  const { def, result, planKey, runId, input } = a;
  const plan = result.plan;
  const at = d.now();

  // 1. The plan file; what an earlier attempt applied directly and the places it passed on (spec 414) are kept.
  const dir = join(d.paths.reflections, def.name);
  const file = join(dir, `${planKey}.json`);
  await mkdir(dir, { recursive: true });
  const prior = await readFile(file, "utf8").then((t) => JSON.parse(t) as { applied?: string[]; released?: { issue: number; for: number }[] }).catch(() => null);
  let applied: string[] | undefined = prior?.applied;
  const released: { issue: number; for: number }[] = Array.isArray(prior?.released) ? [...prior.released] : [];
  const save = async () => { await writeFile(`${file}.tmp`, JSON.stringify({ plan_key: planKey, agent: def.name, at: at.toISOString(), plan, ...(applied ? { applied } : {}), ...(released.length ? { released } : {}) }, null, 2)); await rename(`${file}.tmp`, file); };
  await save();

  // 2. The plan issue: found by its marker (as the App wrote it) or created. Its body is complete only after step 4.
  const open = await d.gh.searchOpenIssuesByMarker(`${PREFIX}${planKey}:`);
  const mine = (marker: string) => open.find((i) => i.author === d.botLogin && i.body.includes(marker));
  const labels = ["reflection", `reflection:${short(def.name)}`];
  const title = `${short(def.name).replace(/^./, (c) => c.toUpperCase())} plan ${at.toISOString().slice(0, 10)}`;
  const direct = prior?.applied ?? null;
  const render = (linked: Linked[] | null, deferred: { title: string; why: string }[], actions: string[], ranking: Ranking | null = null, pairs: { issue: number; for: number }[] = []) => {
    const passed = pairs.length ? `\n\nPlaces passed on: ${pairs.map((r) => `#${r.issue} to #${r.for}`).join(", ")}` : "";
    const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : "None.");
    const items = linked === null
      ? plan.items.map((i) => `${n(i.title)} (${i.kind})`)
      : linked.map((l) => `#${l.issue} ${n(l.title)} (${l.kind}${l.existing ? ", existing issue" : ""}${l.earlier ? ", from an earlier attempt" : ""}${rankText(l, ranking, d.ranking)})${l.charter ? " — charter change: needs the maintainer" : ""}`);
    return [
      n(plan.summary), "",
      "## Observations", list(plan.observations.map((o) => `${n(o.what)} (${n(o.evidence)})`)), "",
      "## Metrics", n(plan.metrics_note) || "None.", "",
      "## Open questions", input.open_questions.length ? input.open_questions.map((q) => `- #${q.issue} (${q.stage}, sent ${q.sent_at}): ${n(q.question)}`).join("\n") : "None.", "", n(plan.open_questions_note), "",
      "## Items", plan.items.length || linked?.length ? list(items) + passed : "This plan has no items.", "",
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
  if (!direct) { applied = actions; await save(); }

  // Spec 240 AC-3 to AC-5: the plan's first items of the agent's kinds are labelled, up to the cap.
  const ranking = await rankItems(d, linked, created, open, def.name, planKey, at, async (pair) => { released.push(pair); await save(); });

  // 4. The body from this attempt's result, linking every item found or created.
  await d.gh.setIssueBody(planIssue, render(linked, deferred, actions, ranking, ranking ? released : []));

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

/** Spec 240 AC-3: the ranking step's deps for an agent, null when the agent has no entry or `max_open` is 0. */
export const rankingOf = (cfg: Pick<Config, "reflection_ranking">, agent: string): ApplyDeps["ranking"] => {
  const e = cfg.reflection_ranking.agents[agent];
  return e && e.max_open > 0 ? { label: e.label, kinds: e.kinds, maxOpen: e.max_open, holdDays: cfg.reflection_ranking.hold_days } : null;
};

const rankText = (l: Linked, ranking: Ranking | null, deps: ApplyDeps["ranking"]) => {
  const r = deps && deps.kinds.includes(l.kind) ? ranking?.items.get(l.issue) : undefined;
  return !r ? "" : r.ahead ? ", ranked ahead" : `, not ranked ahead: ${r.reason}`;
};

/** The latest `reflection.plan` of the agent that has an item pointing at each issue (ms), read from the events index. */
function lastNamed(d: ApplyDeps, agent: string): Map<number, number> {
  const named = new Map<number, number>();
  const db = openIndex(d.paths, { readOnly: true });
  try {
    for (const row of db.prepare("SELECT at, payload FROM events WHERE kind = 'reflection.plan' AND agent = ?").all(agent) as { at: string; payload: string }[]) {
      const at = Date.parse(row.at);
      const items = (JSON.parse(row.payload) as { plan?: { items?: { existing_issue?: number }[] } }).plan?.items ?? [];
      for (const it of items) if (typeof it.existing_issue === "number" && at > (named.get(it.existing_issue) ?? -Infinity)) named.set(it.existing_issue, at);
    }
  } finally { db.close(); }
  return named;
}

/**
 * Spec 240 AC-3 to AC-5: goes through the linked items of the agent's kinds in index order and adds the agent's label
 * while fewer than `maxOpen` open issues not labelled abandoned carry it; when the cap is reached, a stale place
 * (App-labelled, not named by this plan, not claimed, held for `holdDays`) passes to the item. Idempotent: a labelled
 * issue is counted and kept. Each release is handed to `onRelease` before the label is added, so the plan file keeps it between attempts (spec 414). Null when the agent does not rank (the rendering is then unchanged).
 */
async function rankItems(d: ApplyDeps, linked: Linked[], created: Set<number>, open: IssueData[], agent: string, planKey: string, now: Date, onRelease: (pair: { issue: number; for: number }) => Promise<void>): Promise<Ranking | null> {
  if (!d.ranking) return null;
  const { label, kinds, maxOpen, holdDays } = d.ranking;
  const ranking: Ranking = { items: new Map(), released: [] };
  const items = linked.filter((l) => kinds.includes(l.kind));
  if (!items.length) return ranking;
  const carrying = await d.gh.listOpenIssuesByLabel(label);
  const has = new Set(carrying.map((i) => i.number));
  let count = carrying.filter((i) => !i.labels.includes(ABANDONED)).length;
  const named = new Set(linked.map((l) => l.issue));
  const labelled: number[] = [], kept: number[] = [], skipped: { issue: number; reason: string }[] = [];
  // Candidates for giving up a place, found the first time a place is needed: oldest hold first.
  let candidates: { issue: number; since: number }[] | null = null;
  const findCandidates = async (): Promise<{ issue: number; since: number }[]> => {
    if (candidates === null) {
      const last = lastNamed(d, agent);
      candidates = [];
      for (const c of carrying) {
        if (named.has(c.number) || c.labels.includes(ABANDONED) || c.labels.includes(IN_PROGRESS)) continue;
        const labeled = (await d.gh.labelEvents(c.number)).filter((e) => e.label === label && e.action === "labeled").at(-1);
        if (!labeled || labeled.actor !== d.botLogin) continue;
        const since = Math.max(Date.parse(labeled.at), last.get(c.number) ?? -Infinity);
        if (now.getTime() - since >= holdDays * 86_400_000) candidates.push({ issue: c.number, since });
      }
      candidates.sort((x, y) => x.since - y.since || x.issue - y.issue);
    }
    return candidates;
  };
  for (const l of items) {
    if (ranking.items.has(l.issue)) continue;
    const skip = (reason: string) => { ranking.items.set(l.issue, { ahead: false, reason }); skipped.push({ issue: l.issue, reason }); };
    if (has.has(l.issue)) { ranking.items.set(l.issue, { ahead: true }); kept.push(l.issue); continue; }
    const held = created.has(l.issue) ? { state: "open", labels: [] as string[] } : open.find((i) => i.number === l.issue) ?? await d.gh.issue(l.issue);
    if (!held || held.state !== "open") { skip("not open"); continue; }
    if (held.labels.includes(ABANDONED)) { skip(ABANDONED); continue; }
    // Label events are read only for an issue the step would otherwise label: with the cap reached and no stale place, none is.
    if (count >= maxOpen && !(await findCandidates()).length) { skip(`cap of ${maxOpen} reached`); continue; }
    if (!created.has(l.issue) && (await d.gh.labelEvents(l.issue)).some((e) => e.label === label && e.action === "unlabeled" && e.actor !== d.botLogin)) { skip("label removed by hand"); continue; }
    if (count >= maxOpen) {
      const c = (await findCandidates()).shift()!;
      await d.gh.removeLabel(c.issue, label);
      const pair = { issue: c.issue, for: l.issue };
      ranking.released.push(pair);
      await onRelease(pair);
    } else count++;
    await d.gh.addLabels(l.issue, [label]);
    ranking.items.set(l.issue, { ahead: true });
    labelled.push(l.issue);
  }
  d.log({ kind: "reflection-ranking", agent, plan_key: planKey, label, labelled, kept, released: ranking.released, skipped });
  return ranking;
}
