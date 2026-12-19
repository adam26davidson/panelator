// Spec 325 AC-1, AC-2: the meta-reflection's bounded overview and its complete evidence.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeAdapter } from "../src/adapters/fake.ts";
import { agentsDir } from "../src/config.ts";
import { runStage, type RunnerContext, type StageRequest } from "../src/runner/run.ts";
import { loadRegistry } from "../src/standing/registry.ts";
import { EVENT_NAMES } from "../src/standing/events.ts";
import { registryActionsCheck } from "../src/actions/index.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { META_OVERVIEW_MAX_BYTES, META_PROMPT_MAX_BYTES, buildMetaOverview, prepareMetaOverview, type MetaOverview } from "../src/reflection/meta-input.ts";

/** A generated canonical meta input the size of 2026-12-15's (spec 325 AC-6.2); `scale` multiplies its history. */
const HISTORY_SENTINEL = "SENTINEL-only-in-a-historical-body";

function bigMetaInput(scale = 1): Record<string, unknown> {
  const day = (i: number) => new Date(Date.UTC(2026, 6, 1) + i * 3_600_000).toISOString();
  const many = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
  const metric = (i: number) => ({ name: `metric_${i}`, goal: "speed", rationale: "why ".repeat(200), status: "active", buckets: many(14, (b) => ({ bucket: day(b * 168).slice(0, 10), value: b % 3 ? b : null, n: b })) });
  return {
    period: { from: day(0), to: day(168) }, agent: "meta-reflection", parameters: {},
    metrics: { from: day(0), to: day(168), computed_at: day(168), metrics: many(22, metric) },
    open_questions: [{ issue: 9, stage: "spec", sent_at: day(1), question: "Which direction? ".repeat(100) }],
    previous_plans: [{ agent: "meta-reflection", at: day(160), plan_issue: 772, title: "Last", plan: { items: [] }, filed: [], pointed_at: [], deferred: [] }],
    metric_definitions: many(22, (i) => ({ file: `agents/metrics/metric_${i}.yaml`, text: "query: x\n".repeat(200) })),
    snapshots: many(40 * scale, (i) => ({ at: day(i), agent: "delivery-reflection", report: { note: HISTORY_SENTINEL, pad: "s".repeat(14_000) } })),
    all_plans: many(33 * scale, (i) => ({ agent: "delivery-reflection", at: day(i), plan_key: `k${i}`, plan_issue: 1000 + i, title: `Plan ${i} ${"long ".repeat(80)}`, plan: { items: [{ body: HISTORY_SENTINEL + "p".repeat(20_000) }] }, filed: [{ issue: i, state: "open" }], pointed_at: [], deferred: [] })),
    issues: many(109 * scale, (i) => ({ issue: i + 1, total_cost_usd: 1, runs: [{ outcome: "ok" }], note: HISTORY_SENTINEL + "t".repeat(5600) })),
    open_bot_issues: many(190, (i) => ({ number: i + 1, title: `Issue ${i} ${"title ".repeat(60)}`, labels: ["class:tooling"], age_days: i, pointed_by: [] })),
  };
}

const temp = () => mkdtempSync(join(tmpdir(), "meta-input-"));
/** The canonical object rebuilt from the evidence files alone. */
function rebuild(o: MetaOverview): Record<string, unknown> {
  const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
  return Object.fromEntries(o.manifest.map((m) => [m.field, m.type === "value" ? json(m.path) : Array.from({ length: m.count }, (_, i) => json(m.file_pattern.replace("{index}", String(i))))]));
}
async function prepare(input: Record<string, unknown>, dir = temp()) {
  const text = await prepareMetaOverview(input, dir, join(dir, "input.json"));
  return { dir, text, overview: JSON.parse(text) as MetaOverview };
}

describe("meta overview evidence (spec 325 AC-1)", () => {
  it("recovers every field, element, long string, null and order exactly, and changes nothing", async () => {
    const prose = "长い説明 — émoji 🚦 \n".repeat(2000);
    const input = {
      period: { from: "2026-12-01T00:00:00.000Z", to: "2026-12-08T00:00:00.000Z" }, agent: "meta-reflection",
      parameters: { a: null }, metrics: { metrics: [{ name: "m", status: "retired", buckets: [{ bucket: "2026-11-30", value: null, n: 0 }] }] },
      open_questions: [], issues: [null, { issue: 2 }],
      snapshots: [{ at: "2026-12-01", report: 1 }, { at: "2026-12-01", report: 2 }],
      all_plans: [{ at: "2026-07-01", plan: { items: [{ body: prose }] } }],
    };
    const before = structuredClone(input);
    const { dir, overview } = await prepare(input);
    expect(rebuild(overview)).toEqual(input);
    expect(input).toEqual(before);
    expect(overview.manifest.map((m) => m.field)).toEqual(Object.keys(input));
    for (const m of overview.manifest) expect(m.type === "value" ? m.path : m.directory).toBe(join(dir, "evidence", m.type === "value" ? `${m.field}.json` : m.field));
    expect(readFileSync(join(dir, "evidence", "snapshots", "1.json"), "utf8")).toBe(JSON.stringify(input.snapshots[1], null, 2));
    expect(overview.previews.open_questions).toMatchObject({ total: 0, shown: 0, complete: true, entries: [] });
    expect(overview).toMatchObject({ format: "meta-reflection-overview-v1", agent: "meta-reflection", period: input.period, canonical_input_path: join(dir, "input.json") });
    expect((await prepare(input, dir)).text).toBe(JSON.stringify(overview));
    expect(readdirSync(join(dir, "evidence", "snapshots"))).toHaveLength(2);
  });

  it("shortens prose to 240 code points, marks it, and keeps identifiers, buckets and fates", async () => {
    const long = "𝔘".repeat(241), exact = "𝔘".repeat(240);
    const buckets = [{ bucket: "2026-12-07", value: 1.25, n: 3 }, { bucket: "2026-12-14", value: null, n: 0 }];
    const fates = [{ issue: 5, state: "merged", pr: 6 }];
    const { overview } = await prepare({
      agent: "meta-reflection", metrics: { from: "f", to: "t", computed_at: "c", metrics: [{ name: "m", goal: "speed", rationale: long, description: exact, buckets }] },
      previous_plans: [{ agent: "a", at: "2026-12-01", plan_issue: 4, title: long, plan: { items: [{ title: long, existing_issue: 9 }] }, filed: fates, pointed_at: [], deferred: [] }],
      open_questions: [{ issue: 1, sent_at: "2026-12-01", question: "q" }, { issue: 2, sent_at: "2026-12-02", question: long }],
      issues: [{ total_cost_usd: 1.5, runs: [{ outcome: "ok" }, { outcome: "failed" }] }, { total_cost_usd: 2, runs: [{ outcome: "ok" }] }],
      events_summary: { by_kind: {} },
    });
    const p = overview.previews;
    expect(p.current_metrics).toMatchObject({ from: "f", to: "t", computed_at: "c", total: 1, shown: 1, complete: true });
    expect(p.current_metrics!.entries[0]).toEqual({ index: 0, name: "m", goal: "speed", rationale: exact, description: exact, buckets, shortened: ["rationale"] });
    expect(p.latest_plans!.entries[0]).toMatchObject({ plan_issue: 4, title: exact, shortened: ["title"], items: [{ existing_issue: 9, shortened: ["title"] }], filed: fates });
    expect(p.open_questions!.entries).toMatchObject([{ index: 1, issue: 2, question: exact, shortened: ["question"] }, { index: 0, issue: 1, question: "q" }]);
    expect(p.context!.entries).toEqual([{ field: "events_summary", value: { by_kind: {} } }]);
    expect(overview.timelines).toEqual({ qualifying_issues: 2, runs: 3, run_outcomes: { failed: 1, ok: 2 }, total_cost_usd: 3.5 });
  });

  it.each([["shaped like December 15", 1], ["with ten times the history", 10]])("bounds an input %s and keeps all of it", async (_name, scale) => {
    const input = bigMetaInput(scale);
    expect(Buffer.byteLength(JSON.stringify(input))).toBeGreaterThan(2_000_000);
    const { text, overview } = await prepare(input);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(META_OVERVIEW_MAX_BYTES);
    expect(META_OVERVIEW_MAX_BYTES).toBe(96 * 1024);
    expect(META_PROMPT_MAX_BYTES).toBe(128 * 1024);
    expect(text).not.toContain(HISTORY_SENTINEL);
    expect(rebuild(overview)).toEqual(input);
    for (const [, v] of Object.entries(overview.previews)) expect(v).toMatchObject({ shown: v.entries.length, complete: v.shown === v.total });
    expect(overview.previews.historical_plans!.total).toBe(33 * scale);
    expect(overview.previews.snapshots!.total).toBe(40 * scale);
    expect(overview.previews.open_bot_issues!.total).toBe(190);
    expect(overview.timelines.qualifying_issues).toBe(109 * scale);
    expect(Object.values(overview.previews).some((v) => !v.complete)).toBe(true);
    expect(JSON.stringify(buildMetaOverview(structuredClone(input), join("/r", "evidence"), "/r/input.json"))).toBe(JSON.stringify(buildMetaOverview(input, join("/r", "evidence"), "/r/input.json")));
  }, 120_000);

  it("leaves out a record too large for a preview, says so, and admits the ones after it", async () => {
    const huge = { field: "x".repeat(200_000) };
    const { overview } = await prepare({ agent: "meta-reflection", previous_plans: [{ at: "2", filed: [huge] }, { at: "1", filed: [] }], parameters: huge });
    expect(overview.previews.latest_plans).toMatchObject({ total: 2, shown: 1, complete: false, entries: [{ index: 1 }] });
    expect(overview.previews.context).toMatchObject({ total: 1, shown: 0, complete: false, entries: [] });
  });

  it("refuses an input whose mandatory part cannot fit, writing nothing", async () => {
    const dir = temp();
    await expect(prepareMetaOverview({ agent: "x".repeat(META_OVERVIEW_MAX_BYTES) }, dir, "/r/input.json")).rejects.toThrow(/over 98304/);
    await expect(prepareMetaOverview(undefined, dir, "/r/input.json")).rejects.toThrow(/no canonical/);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("the runner's meta presentation (spec 325 AC-1, AC-2, AC-6.3)", () => {
  const def = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")))["meta-reflection"]!;
  async function world() {
    const root = temp(), paths = statePaths(join(root, "state"));
    await ensureStateDirs(paths);
    const fake = fakeAdapter({ events: [], scriptPath: join(import.meta.dirname, "fixtures", "stage-script.ts"), eventsFile: join(import.meta.dirname, "fixtures", "streams", "claude-success.jsonl") });
    const launches: { prompt: string; argv: string[]; evidence: string[]; input: unknown }[] = [];
    const adapter = { ...fake, buildCommand(run: Parameters<typeof fake.buildCommand>[0]) {
      const dir = join(paths.runs, run.runId), command = fake.buildCommand(run);
      launches.push({ prompt: run.prompt, argv: command.argv, evidence: existsSync(join(dir, "evidence")) ? readdirSync(join(dir, "evidence")) : [], input: existsSync(join(dir, "input.json")) ? JSON.parse(readFileSync(join(dir, "input.json"), "utf8")) : null });
      return command;
    } };
    const ctx: RunnerContext = { paths, adapter, systemdScope: false, binDir: join(root, "bin") };
    const standingInput = { agent: "meta-reflection", events: { events: [{ event: "PENDING-EVENT" }], input: bigMetaInput() }, since: null, parameters: { secret: "PARAMETER-STORE" } };
    const req: StageRequest = { def, input: {} as StageRequest["input"], standingInput, issue: 0, attempt: 1, worktree: root, profile: null, runId: "standing-meta-reflection-1-1-fallback" };
    return { paths, ctx, req, launches, standingInput };
  }

  it("writes the evidence in its own run directory before the launch, for an initial, a fallback and a fresh repair run", async () => {
    const { paths, ctx, req, launches, standingInput } = await world();
    for (const runId of ["standing-meta-reflection-1-1", req.runId!]) await runStage(ctx, { ...req, runId });
    await runStage(ctx, { ...req, runId: "standing-meta-reflection-1-1-repair-fresh", resumeFallback: "resume: no init event" });
    expect(launches).toHaveLength(3);
    for (const [i, runId] of ["standing-meta-reflection-1-1", req.runId!, "standing-meta-reflection-1-1-repair-fresh"].entries()) {
      const launch = launches[i]!, dir = join(paths.runs, runId);
      expect(Buffer.byteLength(launch.prompt)).toBeLessThanOrEqual(META_PROMPT_MAX_BYTES);
      expect(launch.prompt).toContain("return the result JSON as your final response");
      for (const absent of [HISTORY_SENTINEL, "PENDING-EVENT", "PARAMETER-STORE"]) expect(launch.prompt).not.toContain(absent);
      const overview = JSON.parse(launch.prompt.split("\n").find((l) => l.startsWith('{"format"'))!) as MetaOverview;
      expect(overview.canonical_input_path).toBe(join(dir, "input.json"));
      for (const m of overview.manifest) expect(existsSync(m.type === "value" ? m.path : m.directory) && (m.type === "value" ? m.path : m.directory).startsWith(join(dir, "evidence"))).toBe(true);
      expect(launch.evidence).toContain("all_plans");
      expect(launch.input).toEqual(standingInput);
    }
  }, 120_000);

  it("keeps a repair reply short, without evidence", async () => {
    const { paths, ctx, req, launches } = await world();
    await runStage(ctx, { ...req, resume: { sessionId: "s", harness: "claude", model: "m" }, replyPrompt: "Fix the result.", runId: "standing-meta-reflection-1-1-repair" });
    expect(launches[0]!.prompt).toBe("Fix the result.");
    expect(existsSync(join(paths.runs, "standing-meta-reflection-1-1-repair", "evidence"))).toBe(false);
  }, 60_000);

  it("starts no harness when the evidence cannot be written or the prompt is too large", async () => {
    const { paths, ctx, req, launches } = await world();
    mkdirSync(join(paths.runs, "blocked"), { recursive: true });
    writeFileSync(join(paths.runs, "blocked", "evidence"), "");
    chmodSync(join(paths.runs, "blocked"), 0o555);
    await expect(runStage(ctx, { ...req, runId: "blocked" })).rejects.toThrow(/EACCES|EPERM/);
    chmodSync(join(paths.runs, "blocked"), 0o755);
    await expect(runStage(ctx, { ...req, def: { ...def, prompt: `${def.prompt}${"x".repeat(META_PROMPT_MAX_BYTES)}` } })).rejects.toThrow(/over 131072/);
    expect(launches).toEqual([]);
  }, 60_000);

  it("renders any other standing agent as before", async () => {
    const { ctx, req, launches } = await world();
    await runStage(ctx, { ...req, def: { ...def, name: "delivery-reflection", prompt: "{{events}}" }, standingInput: { events: { input: { a: 1 } } }, runId: "other" });
    expect(launches[0]!.prompt.split("\n")[0]).toBe('{"input":{"a":1}}');
  }, 60_000);
});
