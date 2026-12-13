// Commands: start, run, complete-failed, restore. The workflow invokes this file with node directly.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { completeCheck, createCheck, type CheckApi } from "./check.ts";
import { Log } from "./board.ts";
import { forRun, loadConfig } from "./config.ts";
import { dockerHardware } from "./docker.ts";
import { cacheDir, readLastGood } from "./last-good.ts";
import { acquireLock, LockTimeout, realClock, type Clock } from "./lock.ts";
import { findPort } from "./port.ts";
import { netFilePath, readNetFile, writeNvsImage, type NvsGenerator } from "./net-config.ts";
import { nvsPartition } from "./partition-table.ts";
import { processRelayRig, type RelayRig } from "./relay-stub.ts";
import { restoreLastGood, type Hardware } from "./restore.ts";
import { emptyBoard, schemaErrors, type HilResult } from "./result.ts";
import { deriveKind, runHil } from "./run.ts";
import { countPath, readBefore, readCount, reopened, writeCount, type BeforeRead } from "./soak-count.ts";
import type { BoardConfig } from "./config.ts";

/**
 * Spec 255 AC-3 and AC-4: whether a published result (hil-result.json and the check run's output.text) carries `before`.
 * The scheduler validates a HIL result against the hil-result.json of the `main` it runs from, and on the `main` this
 * code was written against that schema refuses `before` (additionalProperties false). A run that published `before`
 * before the schema change was deployed would be read as an invalid result, and the PR that makes the change could
 * never pass its own board gate. So the harness computes `before` (runHil's result has it) and publishes it only once
 * this is true, which a follow-up PR sets after this one is merged and the scheduler runs the new schema.
 */
export const PUBLISH_BEFORE = false;

/** The result as published: without `before` until PUBLISH_BEFORE (the carried count still reaches `board.resets`). */
export function published(result: HilResult): HilResult {
  if (PUBLISH_BEFORE || result.before === undefined) return result;
  const { before: _before, ...rest } = result;
  return rest;
}

export interface CliDeps {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  hardware: Pick<Hardware, "flasher" | "serial">;
  clock: Clock;
  nvs?: NvsGenerator;
  /** The rig over the binary of --relay-stub. */
  relayRig?: (binary: string) => RelayRig;
  out: (line: string) => void;
  listPorts?: () => string[];
  portExists?: (path: string) => boolean;
  isAlive?: (pid: number) => boolean;
}

const OPTIONS = {
  "check-name": { type: "string", default: "hil" },
  sha: { type: "string" },
  soak: { type: "boolean", default: false },
  mode: { type: "string", default: "interp" },
  scene: { type: "string" },
  "budget-us": { type: "string" },
  "build-dir": { type: "string" },
  "build-failed": { type: "boolean", default: false },
  result: { type: "string", default: "hil-result.json" },
  state: { type: "string", default: "check-run.json" },
  "relay-stub": { type: "string" },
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
  };
}

function harnessFailure(sha: string, kind: HilResult["kind"], runId: number, message: string): HilResult {
  return {
    outcome: "fail", kind, sha, run_id: runId, board: emptyBoard("ok"),
    tests: [{ name: "harness", status: "fail", duration_ms: 0, message }], reason: message, log: "",
  };
}

async function checkId(deps: CliDeps, statePath: string, name: string, sha: string): Promise<number> {
  if (existsSync(statePath)) return (JSON.parse(readFileSync(statePath, "utf8")) as { id: number }).id;
  const id = await createCheck(api(deps), name, sha);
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
  const cache = cacheDir(deps.env);
  let release: (() => void) | undefined;
  let before: BeforeRead | undefined;
  // Spec 255 AC-3: the write erases the board's count, so with a carried count the lock is taken and the board read first.
  if (existsSync(countPath(cache))) {
    try {
      release = await acquireLock(`${cache}/board.lock`, { clock: deps.clock, timeoutMs: config.timeouts_s.lock * 1000, isAlive: deps.isAlive });
    } catch (e) {
      if (!(e instanceof LockTimeout)) throw e;
      deps.out(`net-config failed: ${e.message}`);
      return 1;
    }
  }
  const dir = mkdtempSync(join(tmpdir(), "hil-net-"));
  try {
    if (release) before = await readBefore({ ...deps.hardware, clock: deps.clock, config }, cache, port.path, "net-config", new Log(), true);
    const file = readNetFile(netFilePath(deps.env));
    const build = values["build-dir"] ? resolve(from, values["build-dir"]) : resolve(import.meta.dirname, "../../../firmware/build");
    const nvs = nvsPartition(readFileSync(join(build, "partition_table", "partition-table.bin")));
    const ca = readFileSync(resolve(from, values.ca), "utf8");
    const image = await writeNvsImage(deps.nvs, dir, { ssid: file.ssid, pass: file.psk, url: values.url, ca }, nvs.size);
    before?.commit();
    const written = await deps.hardware.flasher.writeImage(port.path, { offset: nvs.offset, file: image });
    deps.out(written.ok ? "net-config: written" : "net-config failed: the flash failed");
    return written.ok ? 0 : 1;
  } catch (e) {
    deps.out(`net-config failed: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
    release?.();
  }
}

export async function main(argv: string[], deps: CliDeps): Promise<number> {
  const [command, ...rest] = argv;
  // pnpm passes the `--` of `run net-config -- --url ...` on.
  const { values } = parseArgs({ args: rest[0] === "--" ? rest.slice(1) : rest, options: OPTIONS, allowPositionals: false });
  const env = deps.env;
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
    const id = await createCheck(api(deps), values["check-name"], sha);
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
          ...(deps.nvs ? { network: { env, relay: relayRig(deps, values["relay-stub"]), nvs: deps.nvs } } : {}),
          writeResult: (r) => {
            const errors = schemaErrors(r);
            if (errors) throw new Error(`the result does not validate against hil-result.json: ${errors}`);
            writeFileSync(values.result, JSON.stringify(published(r)));
          },
        },
      );
      result = published(result);
    } catch (e) {
      result = harnessFailure(sha, kind, runId, e instanceof Error ? e.message : String(e));
      writeFileSync(values.result, JSON.stringify(result));
    }
    await completeCheck(api(deps), id, result);
    deps.out(`hil: ${result.outcome}`);
    return result.outcome === "pass" ? 0 : 1;
  }

  if (command === "complete-failed") {
    if (existsSync(values.result)) return 0;
    const id = await checkId(deps, values.state, values["check-name"], sha);
    const result = harnessFailure(sha, kind, runId, "the harness wrote no hil-result.json");
    writeFileSync(values.result, JSON.stringify(result));
    await completeCheck(api(deps), id, result);
    deps.out("hil: fail (the harness wrote no result)");
    return 1;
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
      // Spec 255 AC-3: the board's count is read before the flash erases it, and the count opens again after the banner.
      const hw = { ...deps.hardware, clock: deps.clock, config };
      const log = new Log();
      const before = await readBefore(hw, cache, port.path, lastGood.commit, log);
      before.commit();
      const r = await restoreLastGood(hw, port.path, lastGood, log, false);
      if (!r.ok) {
        deps.out(`restore failed: ${r.why === "flash-failed" ? "the flash failed" : "no boot banner"}: ${r.message}`);
        return 1;
      }
      writeCount(cache, reopened(readCount(cache), lastGood.commit));
      deps.out(`restored: ${r.banner.sha}`);
      return 0;
    } finally {
      release();
    }
  }

  deps.out("usage: cli.ts start|run|complete-failed|restore|net-config [--relay-stub B] [--url U] [--ca F] [--check-name N] [--sha S] [--soak] [--build-dir D] [--build-failed] [--mode interp|aot] [--scene S] [--budget-us N]");
  return 2;
}

if (import.meta.main) {
  const hardware = dockerHardware(process.env);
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
