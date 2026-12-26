import { expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentsDir } from "../src/config.ts";
import { record } from "../src/events/store.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { buildInfraHealthInput } from "../src/standing/infra-health-input.ts";
import { writeAgentState } from "../src/standing/state.ts";
import { validate } from "../src/schema/validate.ts";
import { loadRegistry } from "../src/standing/registry.ts";
import { EVENT_NAMES } from "../src/standing/events.ts";
import { registryActionsCheck } from "../src/actions/index.ts";
import { sweepVolumes, writeDiskSweep } from "../src/service/sweep.ts";

import { awsWorld } from "./helpers/aws.ts";
import { writeLedger, writeCost } from "../src/aws/book.ts";
import { readFileSync } from "node:fs";
import { ActionLog } from "../src/actions/log.ts";
import { ServiceLog } from "../src/service/log.ts";

const NOW = new Date("2026-11-14T12:00:00Z");

it("builds the input from the sweep report, free space, agent states, the last day of the service log and a week of actions", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-input-")));
  await ensureStateDirs(paths);
  await writeAgentState(paths, "findings-filer", { last_run: null, next_run: null, pending_events: [], paused: true, paused_by: "maintainer", failures: 3 });
  await writeDiskSweep(paths, { last_at: NOW.toISOString(), volumes: [{ path: "/t", free_bytes: 1, free_inodes: 2, removed: 0, freed_inodes: 0, holders: [] }] });
  const at = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
  writeFileSync(paths.serviceLog, [
    { at: at(1), kind: "tick", errors: [] }, { at: at(2), kind: "stopped", reason: "restart" }, { at: at(3), kind: "disk-sweep-alarm" },
    { at: at(3), kind: "claim-skipped" }, { at: at(30), kind: "tick" },
  ].map((r) => JSON.stringify(r) + "\n").join(""));
  const row = (h: number) => ({ id: String(h), at: at(h), kind: "pause_agent", args: {}, agent: "a", run_id: "r", why: "x", status: "applied", undo: null });
  writeFileSync(paths.actionsLog, [row(1), row(24 * 8)].map((r) => JSON.stringify(r) + "\n").join(""));
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }) }, [], null, NOW);
  expect(input.service_log.map((r) => r.kind)).toEqual(["tick", "stopped", "disk-sweep-alarm"]);
  expect(input.actions).toHaveLength(1);
  expect(input.free_space).toHaveLength(2);
  expect(input.free_space[0]).toMatchObject({ free_bytes: 5, free_inodes: null });
  expect(input.disk_sweep?.volumes[0].path).toBe("/t");
  expect(Object.keys(input.agents)).toEqual(["findings-filer"]);
  expect(input.skipped_lines).toEqual([]);
  expect(input.unreadable_files).toEqual([]);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
  expect(validate("infra-health-input", { since: null })).toMatchObject({ ok: false });
});

it("builds over torn lines, reads the day's reports of other readers, and collects its own (spec 103 AC-3)", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-torn-")));
  await ensureStateDirs(paths);
  const at = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
  const NUL = "\u0000".repeat(30), j = (r: object) => JSON.stringify(r);
  const other = { at: at(2), kind: "jsonl-skipped-lines", file: "/state/findings/queue.jsonl", skipped: 1, recovered: 0, offsets: [12] };
  const svc = [NUL, j({ at: at(40), kind: "tick" }), j({ at: at(5), kind: "tick" }), NUL, NUL + j({ at: at(4), kind: "telegram", status: "connected" }), NUL + j({ at: at(3), kind: "stopped" }), j(other)];
  writeFileSync(paths.serviceLog, svc.map((l) => l + "\n").join(""));
  const row = (h: number) => ({ id: String(h), at: at(h), kind: "pause_agent", args: {}, agent: "a", run_id: "r", why: "x", status: "applied", undo: null });
  writeFileSync(paths.actionsLog, [j(row(1)), j(row(24 * 8)), NUL, j(row(2))].map((l) => l + "\n").join(""));
  const logs: Record<string, unknown>[] = [];
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }), log: (r) => logs.push(r) }, [], null, NOW);
  expect(input.service_log.map((r) => r.kind)).toEqual(["tick", "stopped", "jsonl-skipped-lines"]);
  expect(input.actions.map((r) => r.id)).toEqual(["1", "2"]);
  const offset = (lines: string[], n: number) => lines.slice(0, n).reduce((a, l) => a + Buffer.byteLength(l) + 1, 0);
  expect(input.skipped_lines).toEqual([
    { file: paths.serviceLog, skipped: 2, recovered: 2, offsets: [0, offset(svc, 3), offset(svc, 4), offset(svc, 5)] },
    { file: paths.actionsLog, skipped: 1, recovered: 0, offsets: [offset([j(row(1)), j(row(24 * 8))], 2)], lines: [3] },
  ]);
  expect("lines" in input.skipped_lines[0]).toBe(false);
  expect(logs.filter((l) => l.kind === "jsonl-skipped-lines").map(({ kind, ...r }) => r)).toEqual(input.skipped_lines);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
  const { skipped_lines, ...without } = input;
  expect(validate("infra-health-input", without)).toMatchObject({ ok: false });
});

it("the checked-in infra health agent loads with its limits", () => {
  const def = loadRegistry("agents/standing", EVENT_NAMES, registryActionsCheck("agents/actions.yaml"))["infra-health"];
  for (const word of ["skipped_lines", "jsonl-skipped-lines", "infra health input", "unreadable_files", "unreadable state file <file>", "state-file-unreadable", "`agents/<name>.json`"]) expect(def.prompt).toContain(word);
  expect(def).toMatchObject({ tier: "standard", worktree: "none", input: "infra-health-input", actions: ["rerun_workflow", "run_agent", "pause_agent", "sweep_volume", "aws_scale"], credentials: ["aws-sso"], trigger: { schedule: "6h", events: ["infra_alarm", "ci_failure_main"] } });
});

it("pins the prompt on the AWS alarm and action (spec 068 AC-8)", () => {
  const text = readFileSync("agents/standing/infra-health.md", "utf8");
  for (const word of ["aws_forecast_over_cap", "aws_scale", "cannot scale: no descriptor", "aws_cap_usd", "20 percent", "by_service", "AWS Cost Explorer"]) expect(text).toContain(word);
  expect(text).toMatch(/`aws_forecast_over_cap` is known/);
});

it("carries the AWS account in its input in three states (spec 068 AC-8)", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-aws-")));
  await ensureStateDirs(paths);
  const freeSpace = async () => ({ bytes: 5, inodes: null });
  const none = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace }, [], null, NOW);
  expect(none.aws).toEqual({ on: false, off_reason: "no aws block", cap_usd: 0, cost: null, reservations: [] });
  expect(validate("infra-health-input", none)).toEqual({ ok: true });

  const off = await awsWorld({ start: NOW.toISOString(), cap: 10 });
  off.setIdentity("999999999999");
  const offIn = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace, aws: off.ctx }, [], null, NOW);
  expect(offIn.aws).toMatchObject({ on: false, off_reason: expect.stringContaining("999999999999"), cap_usd: 10, cost: null, reservations: [] });
  expect(off.calls().map((c) => c[0])).toEqual(["sts"]);
  expect(validate("infra-health-input", offIn)).toEqual({ ok: true });

  const on = await awsWorld({ start: NOW.toISOString(), cap: 10 });
  const base = { why: "charter: a console the maintainer can reach", by: "spec-e", at: "2026-11-01T00:00:00Z" };
  const scale = { kind: "lambda-concurrency", id: "f", up: { expected_monthly_usd: 6, setting: { reserved_concurrency: 1 } }, down: { expected_monthly_usd: 1, setting: { reserved_concurrency: 0 } }, state: "up" } as const;
  await writeLedger(on.ctx.paths, { reservations: [
    { id: "A", what: "the console api functions", expected_monthly_usd: 6, ...base, released_at: null, scale },
    { id: "R", what: "a released thing for tests", expected_monthly_usd: 2, ...base, released_at: "2026-11-05T00:00:00Z" },
    { id: "B", what: "the console storage and so on", expected_monthly_usd: 8, ...base, released_at: null },
  ] });
  const cost = { month: "2026-11", actual_usd: 4, as_of: NOW.toISOString(), cap_usd: 10, reserved_usd: 14, forecast_usd: 11, days_elapsed: 14, days_in_month: 30, source: "ce" as const, by_service: [{ service: "Amazon CloudFront", usd: 3 }, { service: "AWS Cost Explorer", usd: 1 }] };
  await writeCost(on.ctx.paths, cost);
  const onIn = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace, aws: on.ctx }, [], null, NOW);
  expect(onIn.aws.on).toBe(true);
  expect(onIn.aws.off_reason).toBeUndefined();
  expect(onIn.aws).toMatchObject({ cap_usd: 10, cost });
  expect(onIn.aws.cost?.by_service).toEqual(cost.by_service);
  expect(validate("infra-health-input", onIn)).toEqual({ ok: true });
  expect(onIn.aws.reservations.map((r) => r.id)).toEqual(["A", "B"]);
  expect(onIn.aws.reservations[0].scale).toMatchObject({ state: "up" });
  expect(on.calls().map((c) => c[0])).toEqual(["sts"]);
  expect(validate("infra-health-input", onIn)).toEqual({ ok: true });
});

it("pins the prompt's repair of an unreadable disk report beside the unchanged repairs (spec 328 AC-5)", () => {
  const text = readFileSync("agents/standing/infra-health.md", "utf8").replace(/\s+/g, " ");
  for (const sentence of [
    "The scheduler treats an unreadable `disk-sweep.json` as missing: it keeps sweeping and alarming and replaces the file on a successful write, so removing it by hand is not the normal repair for corrupt content; if the file is still unreadable in a later run, investigate a continuing read or write failure.",
    "An entry of `unreadable_files` for `aws/cost.json`, `aws/ledger.json` or an agent's state file, `agents/<name>.json`, is no finding and asks you for no repair.",
    "the scheduler's own tick has sent the maintainer the repair (a notification of the `infra` gate, once per episode)",
    "Name each such file and its error in the summary, with what waits on it: the scheduler's AWS step and every reservation request fail on `aws/cost.json` or `aws/ledger.json`; the agent of an agent's state file is skipped (not launched, its events dropped).",
    "Any other entry of `unreadable_files` is a finding, one per file per run",
    "A `state-file-unreadable` record in the service log for a file absent from this build's `unreadable_files` is a file already repaired and is no finding.",
  ]) expect(text).toContain(sentence);
  expect(text).not.toContain("`disk-sweep.json` and `aws/cost.json` are removed by hand");
  for (const gone of ["Each entry of `unreadable_files` is a finding", "`aws/cost.json` is removed by hand", "`aws/ledger.json` is never removed", "it is restored by hand", "never removed while the agent is registered"]) expect(text).not.toContain(gone);
});

it("shows the replaced disk report and no unreadable entry after a sweep, keeping the earlier record (spec 328 AC-5)", async () => {
  const before = process.env.CLAUDE_CODE_TMPDIR;
  process.env.CLAUDE_CODE_TMPDIR = mkdtempSync(join(tmpdir(), "infra-sweep-tmp-"));
  try {
    const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-rebuilt-")));
    await ensureStateDirs(paths);
    writeFileSync(paths.diskSweep, "");
    const freeSpace = async () => ({ bytes: 20 * 2 ** 30, inodes: 1_000_000 });
    const service = new ServiceLog(paths.serviceLog);
    await sweepVolumes({ paths, repoDir: paths.root, agentsDir: "agents", now: () => NOW, gh: { rerunWorkflowRun: async () => {}, cancelWorkflowRun: async () => {} }, freeSpace, log: (r) => service.write(r), notifier: { notify: async () => {} } });
    const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace }, [], null, new Date(NOW.getTime() + 60_000));
    expect(input.disk_sweep).toMatchObject({ last_at: NOW.toISOString() });
    expect(input.disk_sweep?.volumes).toHaveLength(2);
    expect(input.unreadable_files).toEqual([]);
    expect(input.service_log).toContainEqual(expect.objectContaining({ kind: "state-file-unreadable", file: paths.diskSweep }));
    expect(validate("infra-health-input", input)).toEqual({ ok: true });
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
    else process.env.CLAUDE_CODE_TMPDIR = before;
  }
});

it("leaves an unreadable file's part empty, reports it and goes on (spec 132 AC-3)", async () => {
  const w = await awsWorld({ start: NOW.toISOString(), cap: 10 });
  const paths = w.ctx.paths;
  writeFileSync(paths.diskSweep, "\u0000".repeat(64));
  writeFileSync(paths.awsCost, "");
  writeFileSync(paths.awsLedger, '{"reservations":[');
  const earlier = { at: new Date(NOW.getTime() - 3600_000).toISOString(), kind: "state-file-unreadable", file: paths.diskSweep, error: "e" };
  writeFileSync(paths.serviceLog, JSON.stringify(earlier) + "\n");
  const logs: Record<string, unknown>[] = [];
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }), log: (r) => logs.push(r), aws: w.ctx }, [], null, NOW);
  expect(input.disk_sweep).toBeNull();
  expect(input.aws).toMatchObject({ on: true, cap_usd: 10, cost: null, reservations: [] });
  expect(input.service_log).toEqual([earlier]);
  // in the order read
  expect(input.unreadable_files.map((u) => u.file)).toEqual([paths.diskSweep, paths.awsLedger, paths.awsCost]);
  expect(input.unreadable_files[0].error).toBe(`${paths.diskSweep}: 64 leading NUL bytes`);
  expect(input.unreadable_files[1].error.startsWith(`${paths.awsLedger}: `)).toBe(true);
  expect(input.unreadable_files[2].error).toBe(`${paths.awsCost}: empty file`);
  expect(logs).toEqual(input.unreadable_files.map((u) => ({ kind: "state-file-unreadable", ...u })));
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
  const { unreadable_files, ...without } = input;
  expect(validate("infra-health-input", without)).toMatchObject({ ok: false });
  expect(validate("infra-health-input", { ...input, unreadable_files: [{ file: paths.diskSweep }] })).toMatchObject({ ok: false });
});

it("leaves an unreadable agent state out of agents and lists it between the sweep and AWS (spec 178 AC-5)", async () => {
  const w = await awsWorld({ start: NOW.toISOString(), cap: 10 });
  const paths = w.ctx.paths;
  await writeAgentState(paths, "infra-health", { last_run: null, next_run: null, pending_events: [], paused: false, paused_by: null, failures: 0 });
  const agent = join(paths.agents, "findings-filer.json");
  for (const file of [paths.diskSweep, agent, paths.awsLedger, paths.awsCost]) writeFileSync(file, "\u0000".repeat(64));
  const logs: Record<string, unknown>[] = [];
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }), log: (r) => logs.push(r), aws: w.ctx }, [], null, NOW);
  expect(Object.keys(input.agents)).toEqual(["infra-health"]);
  expect(input.unreadable_files.map((u) => u.file)).toEqual([paths.diskSweep, agent, paths.awsLedger, paths.awsCost]);
  expect(input.unreadable_files[1]).toEqual({ file: agent, error: `${agent}: 64 leading NUL bytes` });
  expect(logs.filter((l) => l.file === agent)).toEqual([{ kind: "state-file-unreadable", ...input.unreadable_files[1] }]);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
});

it("still throws on an error that is not an unreadable file (spec 132 AC-3)", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-agent-")));
  await ensureStateDirs(paths);
  writeFileSync(paths.diskSweep, "");
  const broken = { paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }), log: () => { throw new Error("log failed"); } };
  await expect(buildInfraHealthInput(broken, [], null, NOW)).rejects.toThrow("log failed");
});

it("keeps the day's resumed and tick-overran lines, and the prompt says how a silence reads (spec 164 AC-6, spec 343 AC-8)", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-silence-")));
  await ensureStateDirs(paths);
  const at = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
  const resumed = { at: at(2), kind: "resumed", slept_ms: 12960000, during: "tick" };
  const overran = { at: at(1), kind: "tick-overran", ms: 12985000, started_at: at(5), steps: [{ step: "listing", ms: 12000000 }, { step: "shortlist", ms: 900000 }] };
  writeFileSync(paths.serviceLog, [{ ...overran, at: at(30) }, resumed, overran].map((r) => JSON.stringify(r) + "\n").join(""));
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }) }, [], null, NOW);
  expect(input.service_log).toEqual([resumed, overran]);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
  const text = readFileSync("agents/standing/infra-health.md", "utf8").replace(/\s+/g, " ");
  for (const words of ["`resumed` lines (`slept_ms`, and `during`", "`tick-overran` lines (`ms`, `started_at`, and `steps`: the tick's slowest steps)", "names the tick's slowest steps", "a finding about slow ticks quotes them", "A silence ended by a `resumed` line", "was not a suspend", "rather than asking the maintainer to read the host's journal"]) expect(text).toContain(words);
});

it("counts the day's restarts by how the previous process ended (spec 162 AC-3)", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-restarts-")));
  await ensureStateDirs(paths);
  const at = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
  const started = ["restart", "restart", "restart", "restart", "restart", "SIGTERM", "unclean", "unclean"].map((previous, i) => ({ at: at(10 - i), kind: "started", previous }));
  writeFileSync(paths.serviceLog, [{ at: at(30), kind: "started", previous: "unclean" }, ...started].map((r) => JSON.stringify(r) + "\n").join(""));
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }) }, [], null, NOW);
  expect(input.restarts).toEqual({ unclean: 2, self_update: 5, other: 1 });
  expect(input.service_log).toEqual(started);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
  const { restarts, ...without } = input;
  expect(validate("infra-health-input", without)).toMatchObject({ ok: false });
  expect(validate("infra-health-input", { ...input, restarts: { unclean: -1, self_update: 0, other: 0 } })).toMatchObject({ ok: false });
});

it("counts no restart without a `started` record (spec 162 AC-3)", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-norestarts-")));
  await ensureStateDirs(paths);
  writeFileSync(paths.serviceLog, JSON.stringify({ at: NOW.toISOString(), kind: "stopped", reason: "restart" }) + "\n");
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }) }, [], null, NOW);
  expect(input.restarts).toEqual({ unclean: 0, self_update: 0, other: 0 });
});

it("has the prompt file a restart finding on unclean restarts only (spec 162 AC-4)", () => {
  const text = readFileSync("agents/standing/infra-health.md", "utf8").replace(/\s+/g, " ");
  for (const words of [
    "`started` lines (`previous`, `previous_at`)", "`restarts` (`unclean`, `self_update`, `other`)",
    "`restart_service` is not an action", "no finding however many there are", "When `restarts.unclean` is more than three",
    "the scheduler ended uncleanly <n> times in 24 hours", 'with `noticed_how` "infra health sweep"', "the last `tick` line before it",
  ]) expect(text).toContain(words);
  expect(text).not.toContain("restarting more than three times");
});

/** A state root whose service log holds `lines`, and the input built over it. */
async function built(lines: object[]) {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-ticks-")));
  await ensureStateDirs(paths);
  writeFileSync(paths.serviceLog, lines.map((l) => JSON.stringify(l) + "\n").join(""));
  return buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }) }, [], null, NOW);
}
const iso = (ms: number) => new Date(ms).toISOString();
const START = NOW.getTime() - 23 * 3600_000;
const size = (input: { service_log: unknown; service_log_summary: unknown }) => Buffer.byteLength(JSON.stringify(input.service_log)) + Buffer.byteLength(JSON.stringify(input.service_log_summary));

/** 1,000 ticks 45 s apart, one 20 minutes late, one with an error, a `started` after the 500th and two `stopped`. */
function ordinaryDay() {
  const lines: Record<string, unknown>[] = [];
  let at = START;
  for (let i = 1; i <= 1000; i++) {
    at += i === 700 ? 1_200_000 : 45_000;
    lines.push({ at: iso(at), kind: "tick", n: i, errors: i === 800 ? ["board: timeout"] : [] });
    if (i === 500) lines.push({ at: iso(at + 1), kind: "started", previous: "restart" });
    if (i === 100 || i === 900) lines.push({ at: iso(at + 1), kind: "stopped", reason: "restart" });
  }
  return lines;
}

it("keeps every other line and only the ticks that say something (spec 181 AC-1)", async () => {
  const lines = ordinaryDay();
  const input = await built(lines);
  const tickOf = (n: number) => lines.find((l) => l.n === n)!;
  expect(input.service_log).toEqual([
    { ...tickOf(1), kept: ["first"] },
    lines.find((l) => l.kind === "stopped"),
    { ...tickOf(500), kept: ["before-start"] },
    lines.find((l) => l.kind === "started"),
    { ...tickOf(700), kept: ["gap"], gap_ms: 1_200_000 },
    { ...tickOf(800), kept: ["errors"] },
    lines.filter((l) => l.kind === "stopped")[1],
    { ...tickOf(1000), kept: ["last"] },
  ]);
  expect(input.service_log_summary.omitted).toEqual({});
});

it("names every reason a tick meets, in order, and a gap of exactly twice the interval is none (spec 181 AC-1)", async () => {
  const only = await built([{ at: iso(START), kind: "tick", errors: ["x"] }]);
  expect(only.service_log).toEqual([{ at: iso(START), kind: "tick", errors: ["x"], kept: ["first", "last", "errors"] }]);
  const gaps = await built([0, 90_000, 180_001, 200_000].map((d) => ({ at: iso(START + d), kind: "tick", errors: [] })));
  expect(gaps.service_log.map((r) => [r.kept, r.gap_ms])).toEqual([[["first"], undefined], [["gap"], 90_001], [["last"], undefined]]);
});

it("summarises the ticks per hour and per distinct error (spec 181 AC-3)", async () => {
  const input = await built(ordinaryDay());
  const { ticks } = input.service_log_summary;
  expect(ticks).toMatchObject({ count: 1000, with_errors: 1, gap_threshold_ms: 90_000, errors_other: 0, first_at: iso(START + 45_000) });
  expect(ticks.last_at).toBe(input.service_log.at(-1)!.at);
  expect(ticks.hours.reduce((a, h) => a + h.ticks, 0)).toBe(1000);
  expect(ticks.hours.reduce((a, h) => a + h.with_errors, 0)).toBe(1);
  expect(Math.max(...ticks.hours.map((h) => h.max_gap_ms))).toBe(1_200_000);
  expect(ticks.hours.map((h) => h.hour)).toEqual([...ticks.hours.map((h) => h.hour)].sort());
  expect(ticks.hours[0].hour).toBe(iso(START).slice(0, 13));
  const errored = input.service_log.find((r) => r.kept?.includes("errors"))!.at;
  expect(ticks.errors).toEqual([{ error: "board: timeout", ticks: 1, first_at: errored, last_at: errored }]);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
  const { service_log_summary, ...without } = input;
  expect(validate("infra-health-input", without)).toMatchObject({ ok: false });
  expect(validate("infra-health-input", { ...input, service_log_summary: { omitted: {}, ticks: { ...ticks, hours: [{ hour: "today", ticks: 1, with_errors: 0, max_gap_ms: 0 }] } } })).toMatchObject({ ok: false });
  expect(validate("infra-health-input", { ...input, service_log_summary: { omitted: {}, ticks: { ...ticks, count: -1 } } })).toMatchObject({ ok: false });
});

it("cuts an error text before comparing, and lists the most frequent first (spec 181 AC-3)", async () => {
  const long = "e".repeat(300);
  const input = await built([["rare"], [long + "a", "often"], [long + "b", "often", "often"], ["often"]].map((errors, i) => ({ at: iso(START + i * 1000), kind: "tick", errors })));
  expect(input.service_log_summary.ticks.errors.map((e) => [e.error, e.ticks])).toEqual([["often", 3], [long, 2], ["rare", 1]]);
  expect(input.service_log_summary.ticks.errors[1]).toMatchObject({ first_at: iso(START + 1000), last_at: iso(START + 2000) });
});

it("summarises a window with no tick (spec 181 AC-3, AC-8)", async () => {
  const input = await built([]);
  expect(input.service_log).toEqual([]);
  expect(input.service_log_summary).toEqual({ ticks: { count: 0, with_errors: 0, first_at: null, last_at: null, gap_threshold_ms: 90_000, hours: [], errors: [], errors_other: 0 }, omitted: {} });
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
});

it("keeps a group's first 5 and last 15 lines and counts the rest (spec 181 AC-2)", async () => {
  const lines = Array.from({ length: 3000 }, (_, i) => ({ at: iso(START + i * 1000), kind: "disk-sweep-urgent", n: i }));
  const input = await built(lines);
  expect(input.service_log).toEqual([...lines.slice(0, 5), ...lines.slice(-15)]);
  expect(input.service_log_summary.omitted).toEqual({ "disk-sweep-urgent": 2980 });
});

it("keeps the 20 longest gaps (spec 181 AC-2)", async () => {
  let at = START;
  const lines: Record<string, unknown>[] = [{ at: iso(at), kind: "tick" }];
  for (let i = 0; i < 284; i++) lines.push({ at: iso((at += i === 140 ? 1_109_826 : 100_000 + ((i * 37) % 284))), kind: "tick" });
  lines.push({ at: iso(at + 1000), kind: "tick" });
  const input = await built(lines);
  const gaps = input.service_log.filter((r) => r.kept?.includes("gap"));
  expect(gaps).toHaveLength(20);
  expect(gaps.map((r) => r.gap_ms)).toContain(1_109_826);
  expect(Math.min(...gaps.map((r) => r.gap_ms as number).filter((g) => g !== 1_109_826))).toBeGreaterThanOrEqual(100_000 + 284 - 20);
  expect(gaps.map((r) => r.at)).toEqual(gaps.map((r) => r.at).sort());
  expect(input.service_log_summary.omitted).toEqual({ "tick:gap": 264 });
});

it("tells the agent to judge a full volume by bytes and by held (spec 323 AC-7)", () => {
  const text = readFileSync("agents/standing/infra-health.md", "utf8").replace(/\s+/g, " ");
  for (const said of [
    "bytes when `free_bytes` is, inodes when `free_inodes` is",
    "Read `usage.change` first: growth elsewhere on the volume points outside the state directory (Docker's images and layers, another program, a deleted file still held open), and growth in the state directory points at `largest` and `files`.",
    "Then read `usage.outside` and `usage.change.outside`: a consumer that grew names the source outside the state directory (for `deleted-open`, its `processes` name the programs that hold the files), and growth in `usage.change.unattributed_bytes` lies outside that list; report such growth as not attributed rather than guess its source.",
    "Only a worktree whose `held` is `none` is a chain that did not clean up.",
    "One that is `claim`, `paused` or `blocked` is kept on purpose and one that is `running` is in use: never call these leftovers or propose removing them by hand.",
    "The `disk-sweep-holders` and `disk-sweep-alarm` lines of `service_log` are the timeline of a spell that is over.",
    "at most one `sweep_volume` with `{path, age: \"urgent\"}`",
  ]) expect(text).toContain(said);
  expect(text).not.toContain("a worktree with no claim");
});

const measured = (pad: number) => {
  const name = (i: number) => `${i}`.padEnd(pad, "n");
  const five = <T>(of: (name: string) => T): T[] => [0, 1, 2, 3, 4].map((i) => of(name(i)));
  const mtime = NOW.toISOString(), bytes = 12_345_678_901;
  return {
    usage: { at: mtime, free_bytes: bytes, walked_bytes: bytes, used_bytes: bytes, elsewhere_bytes: bytes, cut: true as const, change: { since: mtime, free_bytes: -bytes, walked_bytes: bytes, elsewhere_bytes: -bytes } },
    holders: five((n) => ({ name: n, inodes: 500_000, bytes, cut: true as const, mtime })),
    largest: five((n) => ({ name: n, bytes, cut: true as const, mtime, held: "running" as const })),
    files: five((n) => ({ name: n, bytes, mtime })),
  };
};

/** Spec 519 AC-6: six readings with 100-byte paths, three processes, four parts and a change for each consumer. */
const withOutside = (usage: ReturnType<typeof measured>["usage"]) => {
  const path = (c: string) => `/${c}`.padEnd(100, "p");
  const names = ["deleted-open", "docker", "temp", "hil-runner", "cache", "repository"] as const;
  const outside = names.map((name) => ({
    name, path: path(name), bytes: 12_345_678_901,
    ...(name === "deleted-open" ? { files: 3, processes: [1, 2, 3].map((pid) => ({ pid, command: "command-name", bytes: 12_345_678_901 })) } : {}),
    ...(name === "docker" ? { parts: ["Images", "Containers", "Local Volumes", "Build Cache"].map((type) => ({ type, bytes: 12_345_678_901 })) } : {}),
  }));
  return { ...usage, outside, unattributed_bytes: 12_345_678_901, change: { ...usage.change, outside: Object.fromEntries(names.map((n) => [n, -12_345_678_901])), unattributed_bytes: -12_345_678_901 } };
};

it("takes a report with the breakdown, and keeps a full-size measurement line whole (spec 323 AC-7)", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-sweep-lines-")));
  await ensureStateDirs(paths);
  const base = measured(200);
  const { holders, largest, files } = base;
  const usage = withOutside(base.usage);
  await writeDiskSweep(paths, { last_at: NOW.toISOString(), volumes: [{ path: "/t", free_bytes: 1, free_inodes: 2, removed: 0, freed_inodes: 0, low_since: NOW.toISOString(), usage, holders, largest, files }] });
  const at = new Date(NOW.getTime() - 3600_000).toISOString();
  const head = { at, path: "/t", free_bytes: 1, free_inodes: 2 };
  const whole = [
    { kind: "disk-sweep-holders", ...head, usage, holders, largest, files },
    { kind: "disk-sweep-alarm", ...head, removed: 0, usage, holders, largest, files },
  ];
  const long = measured(600);
  const over = { kind: "disk-sweep-holders", ...head, ...long };
  writeFileSync(paths.serviceLog, [...whole, over].map((r) => JSON.stringify(r) + "\n").join(""));
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }) }, [], null, NOW);
  expect(Buffer.byteLength(JSON.stringify(whole[1]))).toBeGreaterThan(2048);
  expect(Buffer.byteLength(JSON.stringify(whole[1]))).toBeLessThanOrEqual(8192);
  expect(input.service_log.slice(0, 2)).toEqual(whole);
  const json = JSON.stringify(over);
  expect(Buffer.byteLength(json)).toBeGreaterThan(8192);
  expect(input.service_log[2]).toEqual({ at, kind: "disk-sweep-holders", cut: { bytes: Buffer.byteLength(json), head: json.slice(0, 8192) } });
  expect(input.service_log[2].cut!.head).toContain(`"usage":${JSON.stringify(long.usage)}`);
  expect(input.disk_sweep?.volumes[0]).toMatchObject({ usage, largest, files, low_since: NOW.toISOString() });
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
});

it("cuts a line longer than 2 KiB (spec 181 AC-2)", async () => {
  const long = { at: iso(START + 200_000), kind: "tick", errors: ["z".repeat(5000)] };
  const stopped = { at: iso(START + 300_000), kind: "stopped", reason: "r".repeat(3000) };
  const input = await built([{ at: iso(START), kind: "tick" }, long, stopped]);
  const cut = (l: object) => ({ bytes: JSON.stringify(l).length, head: JSON.stringify(l).slice(0, 2048) });
  expect(input.service_log.slice(1)).toEqual([
    { at: long.at, kind: "tick", kept: ["last", "gap", "errors"], gap_ms: 200_000, cut: cut(long) },
    { at: stopped.at, kind: "stopped", cut: cut(stopped) },
  ]);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
});

it("stays bounded whatever the tick rate, and counts every restart (spec 181 AC-4)", async () => {
  const lines: object[] = [];
  const quota = "q".repeat(500);
  let at = NOW.getTime() - 86_000_000;
  for (let i = 0; i < 80_000; i++) {
    const slept = i > 0 && i % 1600 === 0;
    const late = slept || i === 1;
    if (late) lines.push({ at: iso(at + 1), kind: "resumed", slept_ms: 119_000, during: "sleep" });
    at += late ? 120_000 : 1000;
    lines.push({ at: iso(at), kind: "tick", quota, errors: i % 10 === 0 ? [`board: timeout at ${iso(at)}`] : [] });
    if (i % 2600 === 5 && i / 2600 < 30) lines.push({ at: iso(at), kind: "started", previous: i / 2600 < 10 ? "unclean" : "restart" });
    if (i % 26 === 0 && i / 26 < 3000) lines.push({ at: iso(at), kind: "disk-sweep-urgent" });
  }
  expect(at).toBeLessThanOrEqual(NOW.getTime());
  const input = await built(lines);
  expect(input.restarts).toEqual({ unclean: 10, self_update: 20, other: 0 });
  expect(input.service_log_summary.ticks.count).toBe(80_000);
  expect(input.service_log_summary.ticks.errors).toHaveLength(20);
  expect(input.service_log_summary.ticks.errors_other).toBe(7980);
  expect(input.service_log_summary.ticks.hours.length).toBeLessThanOrEqual(25);
  expect(input.service_log_summary.omitted).toMatchObject({ "disk-sweep-urgent": 2980, "tick:gap": 30, resumed: 30, started: 10, "tick:before-start": 10 });
  expect(size(input)).toBeLessThan(256 * 1024);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
}, 60_000);

it("has the prompt read the summary, and pause on failed runs (spec 181 AC-5)", () => {
  const text = readFileSync("agents/standing/infra-health.md", "utf8").replace(/\s+/g, " ");
  for (const words of [
    "`first` and `last`", "`before-start`", "`gap_ms`", "more than 20 lines keeps its first 5 and last 15", "the 20 longest gaps", "`service_log_summary.omitted`", "carries `cut`",
    "`service_log_summary.ticks`", "`max_gap_ms`", "is no finding by itself", "`service_log_summary.ticks.errors`", "(the `before-start` tick)",
    "A standing agent whose `failed_runs` is three or more", "`failures` is the retry owed (0 or 1)",
  ]) expect(text).toContain(words);
  expect(text).not.toContain("three consecutive failures");
  expect(text).not.toContain("tick summaries");
});

it("files no finding for a torn line (spec 267 AC-1)", () => {
  const text = readFileSync("agents/standing/infra-health.md", "utf8").replace(/\s+/g, " ");
  expect(text).toContain("A torn line (one that did not parse, or parsed after leading NUL bytes were stripped), in `skipped_lines` or in a `jsonl-skipped-lines` record, is no finding and asks for no repair, however many reports name it: every reader of those files already returns what a repair by hand would leave (the record after a NUL prefix, nothing for the rest), and what tore the line is judged by its own limit (a full volume by `disk_full`, a crash by `restarts.unclean`). Name the files and offsets of this build's `skipped_lines` in the summary.");
  for (const gone of ["torn line(s) in <file>", "removed by hand keeping the record it covers", "`index.sqlite` stores byte offsets", "For `actions/log.jsonl` the reports count only while", "A single report with no earlier one is not yet a finding"]) {
    expect(text).not.toContain(gone);
  }
});

const tornActionLog = async (status: "pending" | "applied") => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-action-torn-")));
  await ensureStateDirs(paths);
  const row = { id: "a", at: new Date().toISOString(), kind: "set_parameter", args: { name: "system_work_share", value: 0.5 }, agent: "test", run_id: "run", why: "Adjust the balance of system work", status, undo: null };
  writeFileSync(paths.actionsLog, "\u0000".repeat(20) + "\n" + JSON.stringify(row) + "\n");
  const service = new ServiceLog(paths.serviceLog);
  return { paths, row, log: (r: Record<string, unknown>) => service.write(r) };
};
const actionReports = (rows: { kind?: unknown; file?: unknown }[], paths: { actionsLog: string }) =>
  rows.filter((r) => r.kind === "jsonl-skipped-lines" && r.file === paths.actionsLog) as unknown as { offsets: number[] }[];

it("shows the start-up pair for a torn action log without the line (spec 204 AC-2)", async () => {
  const { paths, row, log } = await tornActionLog("pending");
  await new ActionLog(paths.actionsLog, paths).markStalePending();
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }), log }, [], null, new Date(Date.now() + 60_000));
  const reports = actionReports(input.service_log, paths);
  expect(reports).toHaveLength(2);
  expect(reports[0].offsets).toEqual([0]);
  expect(reports[1].offsets).toEqual(reports[0].offsets);
  expect(input.skipped_lines.filter((s) => s.file === paths.actionsLog)).toEqual([]);
  expect(readFileSync(paths.actionsLog, "utf8")).toBe(JSON.stringify({ ...row, status: "failed", reason: "interrupted before settlement" }) + "\n");
});

it("shows a torn action-log line still there in this build and an earlier one (spec 204 AC-3)", async () => {
  const { paths, log } = await tornActionLog("applied");
  const build = () => buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }), log }, [], null, new Date(Date.now() + 60_000));
  await build();
  const second = await build();
  const earlier = actionReports(second.service_log, paths);
  expect(earlier).toHaveLength(1);
  const current = second.skipped_lines.filter((s) => s.file === paths.actionsLog);
  expect(current).toHaveLength(1);
  expect(current[0].offsets).toEqual(earlier[0].offsets);
});

it("tells infra health what a harness_auth_outage alarm is (spec 311 AC-5)", () => {
  const definition = readFileSync(join(agentsDir, "standing", "infra-health.md"), "utf8").replace(/\s+/g, " ");
  expect(definition).toContain(
    "- An `infra_alarm` of kind `harness_auth_outage`: the outage alarm of one chain (`issue`) or one standing agent (`agent`) whose runs could not authenticate the Claude harness while the scheduler's harness probe did not confirm that the login has ended, so nothing is paused. The maintainer has been told and a finding is filed. An outage that continues past that alarm is a finding, not an action.",
  );
});

it("tells infra health what a harness_start_outage alarm is (spec 344 AC-8)", () => {
  const definition = readFileSync(join(agentsDir, "standing", "infra-health.md"), "utf8").replace(/\s+/g, " ");
  expect(definition).toContain(
    "- An `infra_alarm` of kind `harness_start_outage`: the outage alarm of one chain (`issue`) whose runs could not be started. The maintainer has been told and a finding is filed. An outage that continues past that alarm is a finding, not an action.",
  );
});

it("carries the last 24 hours' tick gaps and idle windows (spec 342 AC-8)", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-gaps-")));
  await ensureStateDirs(paths);
  const at = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
  const sample = (h: number) => record(paths, "slots.sample", at(h), { active: 0, slots: 4, chains: 0, standing: 0 });
  const build = () => buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }) }, [], null, NOW);
  const empty = await build();
  expect(empty.tick_gaps).toEqual({ threshold_minutes: 15, total: { count: 0, minutes: 0 }, gaps: [], omitted: 0 });
  expect(empty.idle_windows).toEqual({ threshold_minutes: 60, total: { count: 0, minutes: 0 }, windows: [], omitted: 0 });
  await record(paths, "issue.claimed", at(40), {}, { issue: 7 });
  for (const h of [40, 30, 23, 1]) await sample(h);
  const input = await build();
  // The gap that ended 30 hours ago is outside the range.
  expect(input.tick_gaps?.gaps.map((g) => [g.from, g.to])).toEqual([[at(30), at(23)], [at(23), at(1)]]);
  expect(input.idle_windows?.windows.map((w) => [w.from, w.to, w.open])).toEqual([[at(1), NOW.toISOString(), true]]);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
  expect(validate("infra-health-input", { ...input, tick_gaps: null, idle_windows: null })).toEqual({ ok: true });
  const { tick_gaps, ...withoutGaps } = input;
  expect(validate("infra-health-input", withoutGaps)).toMatchObject({ ok: false });
  const { idle_windows, ...withoutWindows } = input;
  expect(validate("infra-health-input", withoutWindows)).toMatchObject({ ok: false });
  expect(validate("infra-health-input", { ...input, tick_gaps: { ...tick_gaps, extra: 1 } })).toMatchObject({ ok: false });
});

it("builds with null tick gaps and idle windows, and logs why, when the event index cannot be opened (spec 342 AC-8)", async () => {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "infra-noindex-")));
  await ensureStateDirs(paths);
  rmSync(paths.events, { recursive: true, force: true });
  writeFileSync(paths.events, "not a directory");
  const logs: Record<string, unknown>[] = [];
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }), log: (r) => logs.push(r) }, [], null, NOW);
  expect(input).toMatchObject({ tick_gaps: null, idle_windows: null, free_space: expect.any(Array), service_log: [] });
  expect(logs.filter((l) => l.kind === "error")).toEqual([{ kind: "error", error: expect.stringMatching(/^tick gaps: ./) }]);
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
});

it("names the tick gaps and idle windows and how to read them, and no new finding (spec 342 AC-9)", () => {
  const text = readFileSync("agents/standing/infra-health.md", "utf8").replace(/\s+/g, " ");
  for (const phrase of ["It also holds `tick_gaps` and `idle_windows` for the last 24 hours", "`cause`, where null means none was recorded", "`restarted.previous` `unclean`", "`waiting` with `quota` true waited for a usage limit", "`verify` waited for CI or the board", "`runs` names a long run in flight", "every slot was taken", "Read a silence's cause from the gap's `cause` where it has one", "A whole field that is null could not be computed", "Neither a gap nor an idle window is a finding by itself"]) expect(text).toContain(phrase);
});

const mainChecksInput = async (contents: string | null) => {
  const root = mkdtempSync(join(tmpdir(), "ihi-mc-"));
  const paths = statePaths(root);
  await ensureStateDirs(paths);
  if (contents !== null) writeFileSync(paths.mainChecks, contents);
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }) }, [], null, new Date("2026-12-10T12:00:00Z"));
  rmSync(root, { recursive: true, force: true });
  return input;
};
it("main_checks holds the watcher's reading of main (spec 366 AC-4)", async () => {
  const input = await mainChecksInput('{"$sha":"abc","test":"failed","yanked":"passing"}');
  expect(input.main_checks).toEqual({ sha: "abc", checks: { test: "failed", yanked: "passing" } });
  expect(validate("infra-health-input", input)).toEqual({ ok: true });
  const { main_checks: _omit, ...without } = input;
  expect(validate("infra-health-input", without)).toMatchObject({ ok: false });
});
it("main_checks is null for no file, a file that is not JSON, or one without $sha (spec 366 AC-4)", async () => {
  for (const contents of [null, "not json{", "[1]", '{"test":"failed"}']) {
    const input = await mainChecksInput(contents);
    expect(input.main_checks).toBeNull();
    expect(validate("infra-health-input", input)).toEqual({ ok: true });
  }
});

it("the prompt tells infra health about the workflow run id and failed requests (spec 366 AC-3)", () => {
  const text = readFileSync(join(agentsDir, "standing", "infra-health.md"), "utf8").replace(/\s+/g, " ");
  for (const phrase of [
    "request `rerun_workflow` with the event's `run_id`, which is the workflow run's id",
    "An event whose `run_id` is null names no workflow run",
    "re-ran nothing, and is not that once",
    "the scheduler refuses a third",
    "When `run_id` is null, say in the finding that the event named no run.",
    "`main_checks`",
  ]) expect(text).toContain(phrase);
});
