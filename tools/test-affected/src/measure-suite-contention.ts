import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync, closeSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join, resolve } from "node:path";

/**
 * Spec 460 AC-1 and AC-2: a bounded observation of two whole-suite runs started together, made before any admission
 * exists. Everything that touches the host (processes, clock, load, files) arrives through `Deps`, so the tests run
 * it with injected processes and a fake clock. Raw output stays under `target/suite-contention/` of the invoking
 * worktree.
 */

export const NAMED_FILES = ["bin", "loop-3", "loop-5", "loop-6", "loop-spec-195", "standing-wakes"].map(
  (n) => `tools/scheduler/test/${n}.test.ts`,
);
export const PHASE_MAX_MS = 180_000;
export const GRACE_MS = 5_000;
export const POLL_MS = 5_000;
export const EXPECTED_GROUPS = [
  { name: "tests", order: 0 },
  { name: "after", order: 1 },
  { name: "web", order: 2 },
];

export interface ExecResult {
  code: number;
  out: string;
}
export interface Runner {
  exited: Promise<{ code: number | null; signal: string | null }>;
  /** Signals the runner's whole process group. */
  signal(sig: "SIGTERM" | "SIGKILL"): void;
}
export interface RunnerSpec {
  label: string;
  cmd: string;
  args: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  log: string;
}
export interface Deps {
  now(): number;
  sleep(ms: number): Promise<void>;
  loadavg(): number[];
  cores(): number;
  exec(cmd: string, args: string[], cwd: string): Promise<ExecResult>;
  start(spec: RunnerSpec): Runner;
  exists(path: string): boolean;
  read(path: string): string;
  write(path: string, text: string): void;
  mkdir(path: string): void;
  groups(checkout: string): { name: string; order: number }[];
  otherLoad(): string[];
}

export interface RunnerRecord {
  label: string;
  command: string;
  checkout: string;
  log: string;
  startMs: number;
  endMs?: number;
  exit: "exited" | "cutoff";
  code?: number | null;
  signal?: string | null;
  findings: Findings;
}
export interface Findings {
  timeouts: string[];
  assertions: string[];
  fileTimings: string[] | "unknown";
}
export interface PhaseRecord {
  name: string;
  startMs: number;
  endMs: number;
  overlapMs: number;
  cutoff: boolean;
  runners: RunnerRecord[];
  load: { atMs: number; avg: number[] }[];
  otherLoad: string[];
}
export interface SuiteRecord {
  commit: string;
  node: string;
  vitest: string;
  cores: number;
  workers: string;
  prepareMs: number;
  files: { path: string; present: boolean }[];
  phases: PhaseRecord[];
  outcome: "completed" | "inconclusive";
  reason?: string;
  rawDir: string;
}

/** Timeouts, assertion messages and per-file timings from a runner's output, or explicit unknown. */
export function parseOutput(text: string): Findings {
  const lines = text.split("\n");
  const timeouts = lines.filter((l) => /timed out in \d+ms/i.test(l)).map((l) => l.trim());
  const assertions = lines.filter((l) => /AssertionError|expected .* to /.test(l)).map((l) => l.trim());
  const timings = lines
    .filter((l) => /^\s*[✓❯×]\s+\S+\.test\.ts\b.*\d+ms/.test(l))
    .map((l) => l.trim());
  return { timeouts, assertions, fileTimings: timings.length > 0 ? timings : "unknown" };
}

async function stopAll(deps: Deps, active: Set<Runner>): Promise<void> {
  const list = [...active];
  if (list.length === 0) return;
  for (const r of list) r.signal("SIGTERM");
  let done = false;
  await Promise.race([
    Promise.all(list.map((r) => r.exited)).then(() => {
      done = true;
    }),
    deps.sleep(GRACE_MS),
  ]);
  if (!done) {
    for (const r of list) r.signal("SIGKILL");
    await Promise.race([Promise.all(list.map((r) => r.exited)), deps.sleep(GRACE_MS)]);
  }
  active.clear();
}

async function runPhase(
  deps: Deps,
  name: string,
  specs: RunnerSpec[],
  active: Set<Runner>,
  t0: number,
): Promise<PhaseRecord> {
  const startMs = deps.now() - t0;
  let closed = false;
  const runners = specs.map((spec) => {
    const r = deps.start(spec);
    active.add(r);
    const rec: RunnerRecord = {
      label: spec.label,
      command: `${spec.cmd} ${spec.args.join(" ")}`,
      checkout: spec.cwd,
      log: spec.log,
      startMs: deps.now() - t0,
      exit: "cutoff",
      findings: { timeouts: [], assertions: [], fileTimings: "unknown" },
    };
    r.exited.then((x) => {
      if (closed) return;
      rec.exit = "exited";
      rec.code = x.code;
      rec.signal = x.signal;
      rec.endMs = deps.now() - t0;
    });
    return { r, rec };
  });
  let phaseTail = { cutoff: false, endMs: 0 };
  const load: PhaseRecord["load"] = [];
  const otherLoad = deps.otherLoad();
  const sample = () => load.push({ atMs: deps.now() - t0, avg: deps.loadavg() });
  sample();
  try {
    while (deps.now() - t0 - startMs < PHASE_MAX_MS && runners.some((x) => x.rec.exit === "cutoff")) {
      await Promise.race([deps.sleep(POLL_MS), ...runners.map((x) => x.r.exited)]);
      // let exit callbacks run before the next check
      await Promise.resolve();
      sample();
    }
  } finally {
    closed = true;
    const cutoff = runners.some((x) => x.rec.exit === "cutoff");
    const endMs = deps.now() - t0;
    for (const x of runners) {
      if (x.rec.exit === "cutoff") x.rec.endMs = endMs;
    }
    await stopAll(deps, active);
    for (const x of runners) x.rec.findings = parseOutput(deps.exists(x.rec.log) ? deps.read(x.rec.log) : "");
    phaseTail = { cutoff, endMs };
  }
  const ends = runners.map((x) => x.rec.endMs ?? phaseTail.endMs);
  const starts = runners.map((x) => x.rec.startMs);
  return {
    name,
    startMs,
    endMs: phaseTail.endMs,
    overlapMs: Math.max(0, Math.min(...ends) - Math.max(...starts)),
    cutoff: phaseTail.cutoff,
    runners: runners.map((x) => x.rec),
    load,
    otherLoad,
  };
}
/** The whole observation. Never throws for a failed step: that is an inconclusive record with its reason. */
export async function measure(deps: Deps, worktree: string, active: Set<Runner> = new Set()): Promise<SuiteRecord> {
  const raw = join(worktree, "target", "suite-contention");
  const t0 = deps.now();
  const rec: SuiteRecord = {
    commit: "",
    node: "",
    vitest: "unknown",
    cores: deps.cores(),
    workers: "maxWorkers 50% (vitest.config.ts)",
    prepareMs: 0,
    files: [],
    phases: [],
    outcome: "completed",
    rawDir: "target/suite-contention",
  };
  const fail = (reason: string) => {
    rec.outcome = "inconclusive";
    rec.reason = reason;
  };
  try {
    deps.mkdir(raw);
    const head = await deps.exec("git", ["rev-parse", "HEAD"], worktree);
    rec.commit = head.out.trim();
    rec.node = (await deps.exec("node", ["--version"], worktree)).out.trim();
    const checkouts = [join(raw, "c1"), join(raw, "c2")];
    for (const dir of checkouts) {
      const steps: [string, string[], string][] = [
        ["git", ["clone", "--quiet", worktree, dir], worktree],
        ["git", ["checkout", "--quiet", "--detach", rec.commit], dir],
        ["pnpm", ["install", "--frozen-lockfile"], dir],
      ];
      for (const [cmd, args, cwd] of steps) {
        const r = await deps.exec(cmd, args, cwd);
        if (r.code !== 0) {
          fail(`preparation failed: ${cmd} ${args[0]} exited ${r.code}: ${r.out.trim().split("\n").slice(-3).join(" | ")}`);
          return rec;
        }
      }
    }
    const heads = await Promise.all(checkouts.map((d) => deps.exec("git", ["rev-parse", "HEAD"], d)));
    if (heads.some((h) => h.out.trim() !== rec.commit)) return (fail("the scratch checkouts' heads differ from the commit"), rec);
    if (resolve(checkouts[0]) === resolve(checkouts[1])) return (fail("the two scratch checkouts are the same path"), rec);
    for (const d of checkouts) {
      const g = deps.groups(d);
      if (JSON.stringify(g) !== JSON.stringify(EXPECTED_GROUPS)) {
        return (fail(`${d} does not have spec 278's three whole-suite groups: ${JSON.stringify(g)}`), rec);
      }
    }
    const v = await deps.exec("pnpm", ["exec", "vitest", "--version"], checkouts[0]);
    if (v.code === 0) rec.vitest = v.out.trim();
    rec.prepareMs = deps.now() - t0;

    const phaseStart = deps.now();
    const env = (i: number): Record<string, string | undefined> => {
      const tmp = join(raw, `t${i}`);
      deps.mkdir(tmp);
      return { ...process.env, TMPDIR: tmp, PANELATOR_TEST_PART: undefined };
    };
    rec.files = NAMED_FILES.map((f) => ({ path: f, present: deps.exists(join(checkouts[0], f)) }));
    const present = rec.files.filter((f) => f.present).map((f) => f.path);
    if (present.length > 0) {
      rec.phases.push(
        await runPhase(
          deps,
          "targeted",
          [
            {
              label: "targeted",
              cmd: "pnpm",
              args: ["exec", "vitest", "run", "--project", "tests", ...present],
              cwd: checkouts[0],
              env: env(1),
              log: join(raw, "p1.log"),
            },
          ],
          active,
          phaseStart,
        ),
      );
    }
    const p2 = deps.now();
    rec.phases.push(
      await runPhase(
        deps,
        "whole-suite",
        checkouts.map((cwd, i) => ({
          label: `whole-${i + 1}`,
          cmd: "pnpm",
          args: ["exec", "vitest", "run"],
          cwd,
          env: env(i + 1),
          log: join(raw, `p2-${i + 1}.log`),
        })),
        active,
        p2,
      ),
    );
    if (rec.phases.some((p) => p.runners.length < 1)) fail("a runner could not be started");
  } catch (e) {
    fail(`error: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    await stopAll(deps, active);
  }
  return rec;
}

const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The markdown summary of a record, AC-2: the targeted phase apart from the two whole-suite windows. */
export function renderReport(r: SuiteRecord): string {
  const out: string[] = ["# Measurement: cross-run contention before admission (spec 460 AC-1, AC-2)", ""];
  out.push("## Setup", "");
  out.push(`- Commit: ${r.commit}`, `- Node ${r.node}, Vitest ${r.vitest}`, `- Cores: ${r.cores}; worker setting: ${r.workers}`);
  out.push(`- Preparation (two independent clones, locked install): ${sec(r.prepareMs)}, recorded apart from the phases`);
  out.push(`- Outcome: ${r.outcome}${r.reason ? ` (${r.reason})` : ""}`, "");
  out.push("Named files at this commit:", "");
  for (const f of r.files) out.push(`- \`${f.path}\`: ${f.present ? "present" : "missing or renamed"}`);
  for (const p of r.phases) {
    const title = p.name === "targeted" ? "Targeted phase (one checkout, the named files only)" : "Whole-suite observation window (two checkouts together, no gate)";
    out.push("", `## ${title}`, "");
    out.push(`- Window: ${sec(p.startMs)} to ${sec(p.endMs)}; overlap of the runners: ${sec(p.overlapMs)}; ${p.cutoff ? "CUT OFF at the 180 s ceiling, an incomplete run, neither a pass nor a Vitest timeout" : "all runners exited"}`);
    for (const x of p.runners) {
      const end = x.exit === "cutoff" ? "cut off (incomplete)" : `exit code ${x.code ?? "none"}, signal ${x.signal ?? "none"}`;
      out.push(`- ${x.label}: \`${x.command}\`, ${sec(x.startMs)} to ${sec(x.endMs ?? p.endMs)}, ${end}`);
      out.push(`  - timeouts: ${x.findings.timeouts.length ? x.findings.timeouts.join("; ") : "none emitted"}`);
      out.push(`  - assertion messages: ${x.findings.assertions.length ? x.findings.assertions.join("; ") : "none emitted"}`);
      out.push(`  - completed file timings: ${x.findings.fileTimings === "unknown" ? "unknown" : x.findings.fileTimings.join("; ")}`);
    }
    out.push(`- Load average samples (1, 5, 15 min): ${p.load.map((l) => `${sec(l.atMs)}: ${l.avg.map((n) => n.toFixed(2)).join("/")}`).join("; ")}`);
    out.push(`- Other visible suite or build processes at start (the host was not exclusive): ${p.otherLoad.length ? p.otherLoad.join("; ") : "none seen"}`);
  }
  out.push("", `Raw output: \`${r.rawDir}/\` (ignored by git).`, "");
  return out.join("\n");
}

function realDeps(): Deps {
  const run = (cmd: string, args: string[], cwd: string): Promise<ExecResult> =>
    new Promise((res) => {
      const p = spawn(cmd, args, { cwd, shell: cmd === "pnpm", stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (out += d));
      p.on("error", (e) => res({ code: 127, out: String(e) }));
      p.on("close", (code) => res({ code: code ?? 1, out }));
    });
  return {
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    loadavg: () => loadavg(),
    cores: () => cpus().length,
    exec: run,
    start(spec) {
      const fd = openSync(spec.log, "w");
      const env = { ...spec.env };
      for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
      const p = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: env as NodeJS.ProcessEnv, shell: spec.cmd === "pnpm", detached: true, stdio: ["ignore", fd, fd] });
      closeSync(fd);
      const exited = new Promise<{ code: number | null; signal: string | null }>((res) => {
        p.on("error", () => res({ code: 127, signal: null }));
        p.on("exit", (code, signal) => res({ code, signal }));
      });
      return {
        exited,
        signal(sig) {
          try {
            process.kill(-(p.pid ?? 0), sig);
          } catch {
            /* group already gone */
          }
        },
      };
    },
    exists: existsSync,
    read: (p) => readFileSync(p, "utf8"),
    write: (p, t) => writeFileSync(p, t),
    mkdir: (p) => void mkdirSync(p, { recursive: true }),
    groups(checkout) {
      const script =
        'import(process.argv[1]).then(m=>console.log(JSON.stringify(m.suiteProjects("").map(p=>({name:p.test.name,order:p.test.sequence.groupOrder})))))';
      const r = spawnSync(process.execPath, ["-e", script, join(checkout, "tools/scheduler/test/helpers/suite-projects.ts")], { cwd: checkout, encoding: "utf8" });
      try {
        return JSON.parse(r.stdout);
      } catch {
        return [];
      }
    },
    otherLoad() {
      const r = spawnSync("ps", ["-eo", "args"], { encoding: "utf8" });
      return r.stdout
        .split("\n")
        .filter((l) => /vitest|cargo|idf\.py|pnpm (test|run test)/.test(l) && !/measure-suite-contention|ps -eo/.test(l))
        .map((l) => l.trim().slice(0, 80))
        .slice(0, 10);
    },
  };
}

if (import.meta.main) {
  const worktree = process.cwd();
  const deps = realDeps();
  const active = new Set<Runner>();
  const onSignal = (sig: NodeJS.Signals) => {
    void stopAll(deps, active).then(() => process.exit(sig === "SIGINT" ? 130 : 143));
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  const record = await measure(deps, worktree, active);
  const raw = join(worktree, "target", "suite-contention");
  deps.mkdir(raw);
  deps.write(join(raw, "record.json"), JSON.stringify(record, null, 2));
  deps.write(join(raw, "report.md"), renderReport(record));
  console.log(`record: target/suite-contention/record.json (${record.outcome}${record.reason ? `: ${record.reason}` : ""})`);
  process.exit(0);
}
