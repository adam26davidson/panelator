// Commands: start, run, complete-failed, restore. The workflow invokes this file with node directly.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CheckError, completeCheck, createCheck, listCheckRuns, type CheckApi } from "./check.ts";
import { Log } from "./board.ts";
import { hostKind, realHostProbe, ssProbe, type HostKind, type LinkProbe } from "./link.ts";
import { forRun, loadConfig, type BoardConfig } from "./config.ts";
import { clearEvidence, publish } from "./evidence.ts";
import { dockerHardware } from "./docker.ts";
import { realEndToEnd, type Artifacts, type EndToEnd } from "./e2e.ts";
import { cacheDir, readLastGood } from "./last-good.ts";
import { acquireLock, LockTimeout, realClock, type Clock } from "./lock.ts";
import type { Status } from "./lines.ts";
import { findPort } from "./port.ts";
import { netFilePath, readNetFile, writeNvsImage, type NvsGenerator } from "./net-config.ts";
import { nvsPartition } from "./partition-table.ts";
import type { Run } from "./portal.ts";
import { processRelayRig, type RelayRig } from "./relay-stub.ts";
import { readBefore, restoreLastGood, type Hardware } from "./restore.ts";
import { closeBefore, closeNetConfig, countPath, openBack, readCount, reported, writeCount } from "./soak-count.ts";
import { fitResult, harnessFailure, schemaErrors, type HilResult } from "./result.ts";
import { deriveKind, runHil } from "./run.ts";

export interface CliDeps {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  hardware: Pick<Hardware, "flasher" | "serial">;
  clock: Clock;
  nvs?: NvsGenerator;
  /** The probe of the stub's connection and the rig host's kind; the real ones when left out (spec 276). */
  linkProbe?: LinkProbe;
  /** The commands of the portal test; the real ones when absent. */
  commands?: Run;
  hostKind?: (host: string) => HostKind;
  /** The rig over the binary of --relay-stub. */
  relayRig?: (binary: string) => RelayRig;
  /** The end-to-end test's reach over the artifacts of --backend, --test-host and --modules; the real one when absent. */
  endToEnd?: (artifacts: Artifacts) => EndToEnd;
  out: (line: string) => void;
  listPorts?: () => string[];
  portExists?: (path: string) => boolean;
  isAlive?: (pid: number) => boolean;
}

const OPTIONS = {
  "check-name": { type: "string", default: "hil" },
  sha: { type: "string" },
  "board-result": { type: "string", default: "" },
  soak: { type: "boolean", default: false },
  mode: { type: "string", default: "interp" },
  scene: { type: "string" },
  "budget-us": { type: "string" },
  "build-dir": { type: "string" },
  "build-failed": { type: "boolean", default: false },
  result: { type: "string", default: "hil-result.json" },
  "console-log": { type: "string", default: "hil-console.log" },
  state: { type: "string", default: "check-run.json" },
  "relay-stub": { type: "string" },
  backend: { type: "string" },
  "test-host": { type: "string" },
  modules: { type: "string" },
  url: { type: "string" },
  ca: { type: "string" },
} as const;

function need(env: CliDeps["env"], name: string): string {
  const v = env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

function api(deps: CliDeps): CheckApi {
  return {
    fetch: deps.fetch,
    apiUrl: deps.env.GITHUB_API_URL || "https://api.github.com",
    repo: need(deps.env, "GITHUB_REPOSITORY"),
    token: need(deps.env, "GITHUB_TOKEN"),
    sleep: (ms) => deps.clock.sleep(ms),
  };
}

interface State { id: number; name?: string; sha?: string; completed?: boolean }

function readState(path: string): State {
  return JSON.parse(readFileSync(path, "utf8")) as State;
}

/** Records in the state file that the check run was completed (spec 258 AC-3). */
function markCompleted(path: string, id: number, name: string, sha: string): void {
  const old = existsSync(path) ? readState(path) : { id };
  writeFileSync(path, JSON.stringify({ ...old, id, name: old.name ?? name, sha: old.sha ?? sha, completed: true }));
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Spec 424 AC-4: the producing workflow run's URL, or undefined when any of the three variables is unset. */
export function runUrl(env: CliDeps["env"]): string | undefined {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = env;
  return server && repo && run ? `${server}/${repo}/actions/runs/${run}` : undefined;
}

async function checkId(deps: CliDeps, statePath: string, name: string, sha: string): Promise<number> {
  if (existsSync(statePath)) return readState(statePath).id;
  const id = await createCheck(api(deps), name, sha, runUrl(deps.env), deps.env.GITHUB_RUN_ID || undefined);
  writeFileSync(statePath, JSON.stringify({ id, name, sha }));
  return id;
}

/** Without --relay-stub the NVS is still written when it can be; starting a stub then says why it cannot. */
function relayRig(deps: CliDeps, binary: string | undefined): RelayRig {
  if (binary) return (deps.relayRig ?? processRelayRig)(resolve(binary));
  const missing = async (): Promise<never> => {
    throw new Error("no relay stub was given (--relay-stub)");
  };
  return { genCert: missing, start: missing, stopAll: async () => {} };
}

/** Writes the network configuration onto a developer's board: the rig file's network, the URL and CA given. */
async function netConfig(
  deps: CliDeps,
  values: { url?: string; ca?: string; "build-dir"?: string },
  ports: Parameters<typeof findPort>[0],
  config: BoardConfig,
): Promise<number> {
  const from = deps.env.INIT_CWD || process.cwd();
  if (!values.url || !values.ca || !deps.nvs) {
    deps.out("usage: cli.ts net-config --url <url> --ca <file> [--build-dir D]");
    return 2;
  }
  const port = findPort(ports);
  if (!port.found) {
    deps.out(`net-config failed: no port: ${port.reason}`);
    return 1;
  }
  // The write erases the board's count and keeps its image: with a carried count, the board is read first (spec 255 AC-3).
  const cache = cacheDir(deps.env);
  let release: (() => void) | undefined;
  let line: Status | null = null;
  const dir = mkdtempSync(join(tmpdir(), "hil-net-"));
  try {
    if (existsSync(countPath(cache))) {
      try {
        release = await acquireLock(`${cache}/board.lock`, { clock: deps.clock, timeoutMs: config.timeouts_s.lock * 1000, isAlive: deps.isAlive });
      } catch (e) {
        if (!(e instanceof LockTimeout)) throw e;
        deps.out(`net-config failed: ${e.message}`);
        return 1;
      }
      line = await readBefore({ ...deps.hardware, clock: deps.clock, config }, port.path, "");
      reported(cache, line); // only the `seen` of the count moves; the close below reads the board's own line
    }
    const file = readNetFile(netFilePath(deps.env));
    const build = values["build-dir"] ? resolve(from, values["build-dir"]) : resolve(import.meta.dirname, "../../../firmware/build");
    const nvs = nvsPartition(readFileSync(join(build, "partition_table", "partition-table.bin")));
    const ca = readFileSync(resolve(from, values.ca), "utf8");
    const image = await writeNvsImage(deps.nvs, dir, { ssid: file.ssid, pass: file.psk, url: values.url, ca }, nvs.size);
    if (release) {
      const closed = closeNetConfig(readCount(cache), line);
      if (closed) writeCount(cache, closed);
    }
    const written = await deps.hardware.flasher.writeImage(port.path, { offset: nvs.offset, file: image });
    deps.out(written.ok ? "net-config: written" : "net-config failed: the flash failed");
    return written.ok ? 0 : 1;
  } catch (e) {
    deps.out(`net-config failed: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    release?.();
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function main(argv: string[], deps: CliDeps): Promise<number> {
  const [command, ...rest] = argv;
  // pnpm passes the `--` of `run net-config -- --url ...` on.
  const { values } = parseArgs({ args: rest[0] === "--" ? rest.slice(1) : rest, options: OPTIONS, allowPositionals: false });
  const env = deps.env;
  // A file of an earlier invocation is never what this run publishes (spec 478 AC-5): cleared before anything can fail.
  if (command === "run") clearEvidence(values["console-log"]);
  const mode = values.mode;
  if (mode !== "interp" && mode !== "aot") {
    deps.out(`--mode must be interp or aot, got ${mode}`);
    return 2;
  }
  const runId = Number(env.GITHUB_RUN_ID ?? 0);
  const kind = deriveKind(env.GITHUB_EVENT_NAME ?? "", env.GITHUB_REF ?? "", values.soak);
  const sha = values.sha || env.GITHUB_SHA || "";
  const budgetText = values["budget-us"];
  if (budgetText !== undefined && !/^[1-9][0-9]*$/.test(budgetText)) {
    deps.out(`--budget-us must be a decimal integer, got ${budgetText}`);
    return 2;
  }
  if (values.scene !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(values.scene)) {
    deps.out(`--scene must match [a-z0-9][a-z0-9-]*, got ${values.scene}`);
    return 2;
  }
  // All three or none (spec 309 AC-5): a run given some would skip milestone 3's proof quietly.
  const artifactOptions = ["backend", "test-host", "modules"] as const;
  const absent = artifactOptions.filter((o) => !values[o]);
  if (command === "run" && absent.length > 0 && absent.length < artifactOptions.length) {
    deps.out(`--backend, --test-host and --modules go together; missing: ${absent.map((o) => `--${o}`).join(", ")}`);
    return 2;
  }
  const artifacts: Artifacts | null = absent.length === 0 ? { backend: resolve(values.backend!), testHost: resolve(values["test-host"]!), modules: resolve(values.modules!) } : null;
  let config;
  try {
    config = forRun(loadConfig(), {
      ...(values.scene !== undefined ? { scene: values.scene } : {}),
      ...(budgetText !== undefined ? { budgetUs: Number(budgetText) } : {}),
    });
  } catch (e) {
    deps.out(e instanceof Error ? e.message : String(e));
    return 2;
  }
  const ports = {
    env,
    list: deps.listPorts ?? (() => readdirSync("/dev/serial/by-id")),
    exists: deps.portExists ?? existsSync,
    prefixes: config.port_prefixes,
  };

  if (command === "start") {
    const id = await createCheck(api(deps), values["check-name"], sha, runUrl(deps.env), env.GITHUB_RUN_ID || undefined);
    writeFileSync(values.state, JSON.stringify({ id, name: values["check-name"], sha }));
    deps.out(`check run ${id} started on ${sha}`);
    return 0;
  }

  if (command === "run") {
    const id = await checkId(deps, values.state, values["check-name"], sha);
    const runUrl = `${env.GITHUB_SERVER_URL || "https://github.com"}/${env.GITHUB_REPOSITORY}/actions/runs/${runId}`;
    let result: HilResult;
    try {
      result = await runHil(
        { kind, sha, runId, mode, checkName: values["check-name"], buildDir: values["build-dir"] ?? null, ...(values["build-failed"] ? { buildFailed: { runUrl } } : {}) },
        {
          ...deps.hardware,
          clock: deps.clock,
          config,
          cache: cacheDir(env),
          ports,
          isAlive: deps.isAlive,
          ...(deps.commands ? { commands: deps.commands } : {}),
          ...(artifacts ? { e2e: deps.endToEnd ? deps.endToEnd(artifacts) : realEndToEnd(artifacts, { env, cache: cacheDir(env) }) } : {}),
          ...(deps.nvs ? { network: { env, relay: relayRig(deps, values["relay-stub"]), nvs: deps.nvs, probe: deps.linkProbe ?? ssProbe(), hostKind: deps.hostKind ?? ((h: string) => hostKind(h, realHostProbe)) } } : {}),
          writeEvidence: (text) => publish(values["console-log"], text),
          writeResult: (r) => {
            const errors = schemaErrors(r);
            if (errors) throw new Error(`the result does not validate against hil-result.json: ${errors}`);
            const fitted = fitResult(r);
            const fitErrors = schemaErrors(fitted);
            if (fitErrors) throw new Error(`the result does not validate against hil-result.json: ${fitErrors}`);
            writeFileSync(values.result, JSON.stringify(fitted));
          },
        },
      );
    } catch (e) {
      result = harnessFailure(sha, kind, runId, errText(e));
    }
    result = fitResult(result);
    writeFileSync(values.result, JSON.stringify(result));
    try {
      await completeCheck(api(deps), id, result);
    } catch (e) {
      deps.out(`hil: the check run was not completed: ${errText(e)}`);
      return 1;
    }
    markCompleted(values.state, id, values["check-name"], sha);
    deps.out(`hil: ${result.outcome}`);
    return result.outcome === "pass" ? 0 : 1;
  }

  if (command === "complete-failed") {
    if (existsSync(values.state) && readState(values.state).completed === true) return 0;
    const name = values["check-name"];
    const id = await checkId(deps, values.state, name, sha);
    const failWith = async (message: string): Promise<number> => {
      const failure = fitResult(harnessFailure(sha, kind, runId, message));
      writeFileSync(values.result, JSON.stringify(failure));
      try {
        await completeCheck(api(deps), id, failure);
      } catch (e) {
        deps.out(`hil: the check run was not completed: ${errText(e)}`);
        return 1;
      }
      markCompleted(values.state, id, name, sha);
      deps.out(`hil: fail (${message})`);
      return 1;
    };
    let written: HilResult | undefined;
    let invalid = "the harness wrote no hil-result.json";
    if (existsSync(values.result)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(values.result, "utf8"));
        const errors = schemaErrors(parsed);
        if (errors) invalid = `hil-result.json is not a valid result: ${errors}`;
        else written = parsed as HilResult;
      } catch (e) {
        invalid = `hil-result.json is not a valid result: ${errText(e)}`;
      }
    }
    if (!written) return failWith(invalid);
    const fitted = fitResult(written);
    if (fitted !== written) writeFileSync(values.result, JSON.stringify(fitted));
    try {
      await completeCheck(api(deps), id, fitted);
    } catch (e) {
      if (e instanceof CheckError && e.status !== null && e.status >= 400 && e.status < 500 && e.status !== 429) {
        return failWith(`GitHub refused the result: ${e.status} ${e.body}`);
      }
      deps.out(`hil: the check run was not completed: ${errText(e)}`);
      return 1;
    }
    markCompleted(values.state, id, name, sha);
    deps.out(`hil: ${fitted.outcome} (completed by the last step)`);
    return 0;
  }

  if (command === "complete-abandoned") {
    // Spec 513 AC-2: completes this workflow run's HIL check runs that the board job left in progress.
    if (!env.GITHUB_RUN_ID) {
      deps.out("GITHUB_RUN_ID is not set");
      return 2;
    }
    const client = api(deps);
    let found;
    try {
      found = await listCheckRuns(client, sha);
    } catch (e) {
      deps.out(`hil: the check runs of ${sha} could not be read: ${errText(e)}`);
      return 1;
    }
    const mine = found.filter((c) => c.status !== "completed" && (c.name === "hil" || c.name.startsWith("hil-")) && c.external_id === env.GITHUB_RUN_ID);
    if (mine.length === 0) {
      deps.out("hil: no check run of this workflow run was left in progress");
      return 0;
    }
    let code = 0;
    for (const c of mine) {
      const message = `the board job ended (${values["board-result"]}) without completing this check run: its runner stopped or lost the job`;
      try {
        await completeCheck(client, c.id, fitResult(harnessFailure(sha, kind, runId, message)));
        deps.out(`hil: completed abandoned check run ${c.id} (${c.name})`);
      } catch (e) {
        deps.out(`hil: check run ${c.id} was not completed: ${errText(e)}`);
        code = 1;
      }
    }
    return code;
  }

  if (command === "net-config") return netConfig(deps, values, ports, config);

  if (command === "restore") {
    const lastGood = readLastGood(cacheDir(env));
    if (!lastGood) {
      deps.out("restore failed: no last-good image in the cache");
      return 1;
    }
    const port = findPort(ports);
    if (!port.found) {
      deps.out(`restore failed: no port: ${port.reason}`);
      return 1;
    }
    // The board lock of a run, and the read before the flash (spec 255 AC-3).
    const cache = cacheDir(env);
    let release: () => void;
    try {
      release = await acquireLock(`${cache}/board.lock`, { clock: deps.clock, timeoutMs: config.timeouts_s.lock * 1000, isAlive: deps.isAlive });
    } catch (e) {
      if (!(e instanceof LockTimeout)) throw e;
      deps.out(`restore failed: ${e.message}`);
      return 1;
    }
    try {
      const hw = { ...deps.hardware, clock: deps.clock, config };
      const line = await readBefore(hw, port.path, lastGood.commit);
      reported(cache, line); // only the `seen` of the count moves; the close below reads the board's own line
      const r = await restoreLastGood(hw, port.path, lastGood, new Log(), false, () => {
        const closed = closeBefore(readCount(cache), line);
        if (closed) writeCount(cache, closed);
      });
      if (!r.ok) {
        deps.out(`restore failed: ${r.why === "flash-failed" ? "the flash failed" : "no boot banner"}: ${r.message}`);
        return 1;
      }
      writeCount(cache, openBack(readCount(cache), lastGood.commit));
      deps.out(`restored: ${r.banner.sha}`);
      return 0;
    } finally {
      release();
    }
  }

  deps.out("usage: cli.ts start|run|complete-failed|complete-abandoned|restore|net-config [--relay-stub B] [--backend B --test-host B --modules D] [--url U] [--ca F] [--check-name N] [--sha S] [--board-result R] [--soak] [--build-dir D] [--build-failed] [--mode interp|aot] [--scene S] [--budget-us N] [--console-log F]");
  return 2;
}

if (import.meta.main) {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    console.log(e instanceof Error ? e.message : String(e));
    process.exit(2);
  }
  const hardware = dockerHardware(process.env, config.timeouts_s);
  main(process.argv.slice(2), {
    env: process.env,
    fetch,
    hardware,
    nvs: hardware.nvs,
    clock: realClock,
    out: (line) => console.log(line),
  }).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    },
  );
}
