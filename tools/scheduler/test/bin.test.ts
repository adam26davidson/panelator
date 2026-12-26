import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ActionLog } from "../src/actions/log.ts";
import { writeLedger } from "../src/aws/book.ts";
import { agentsDir } from "../src/config.ts";
import { statePaths, type StatePaths } from "../src/state/paths.ts";
import { ACCOUNT, fakeAwsCommand } from "./helpers/aws.ts";

// Spec 088: the service entry point's configuration-error path (exit 78), run as systemd runs it.
const bin = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "scheduler.ts");
const PREFIX = "panelator-scheduler: ";

function run(edit: (agents: string) => void = () => {}, appId = 1) {
  const root = mkdtempSync(join(tmpdir(), "bin-test-"));
  const agents = join(root, "agents");
  cpSync(agentsDir, agents, { recursive: true });
  edit(agents);
  const stateDir = join(root, "state");
  const config = join(root, "config.json");
  writeFileSync(config, JSON.stringify({
    repo: "o/r", maintainer: "m", state_dir: stateDir,
    app: { id: appId, installation_id: appId, private_key_path: join(root, "key.pem"), bot_login: "bot[bot]" },
    credentials: { dir: join(root, "credentials") },
    telegram: { credentials_path: join(root, "telegram.json") },
  }));
  const r = spawnSync(process.execPath, [bin, "--config", config, "--agents-dir", agents], { encoding: "utf8", timeout: 25_000, env: { ...process.env, HOME: root } });
  const logFile = join(stateDir, "log", "service.jsonl");
  const serviceLog = existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  return { status: r.status, stderr: r.stderr, serviceLog, agents, stateDir };
}

/** Asserts exit 78 and a config-error record whose reason is the stderr line; returns the reason. */
function expectConfigError(r: ReturnType<typeof run>): string {
  expect(r.status).toBe(78);
  const line = r.stderr.trim().split("\n").at(-1)!;
  expect(line.startsWith(PREFIX)).toBe(true);
  const reason = line.slice(PREFIX.length);
  const last = r.serviceLog.at(-1);
  expect(last.kind).toBe("config-error");
  expect(last.reason).toBe(reason);
  return reason;
}

describe("bin/scheduler.ts configuration errors", () => {
  it('inherits the unavailable Codex stand-in in real scheduler subprocess environments', () => {
    const r = spawnSync('codex', ['app-server'], { env: { ...process.env }, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toBe('');
  });
  it("AC-1: a bad standing definition exits 78", () => {
    const r = run((a) => {
      const f = join(a, "standing", "findings-filer.md");
      const text = readFileSync(f, "utf8");
      writeFileSync(f, text.replace(/^---\n/, "---\nunknown: true\n"));
    });
    const reason = expectConfigError(r);
    expect(reason.startsWith(`${r.agents}/standing/findings-filer.md: `)).toBe(true);
    expect(reason).toContain("must NOT have additional properties");
  }, 30_000);

  it.each([
    ["actions.yaml", (a: string) => writeFileSync(join(a, "actions.yaml"), "[]"), "actions.yaml: expected action map"],
    ["parameters.yaml", (a: string) => writeFileSync(join(a, "parameters.yaml"), JSON.stringify([{ name: "Bad Name" }])), "parameters.yaml: parameter 0: "],
    ["credentials.yaml", (a: string) => writeFileSync(join(a, "credentials.yaml"), "- {name: x, extra: 1}\n"), "credentials.yaml: "],
    ["a metrics definition", (a: string) => appendFileSync(join(a, "metrics", "issue_to_merge_days.yaml"), "\nextra: 1\n"), "issue_to_merge_days.yaml: extra"],
  ])("AC-2: a broken %s exits 78", (_n, edit, fragment) => {
    const reason = expectConfigError(run(edit));
    expect(reason).toContain(fragment);
  }, 30_000);

  it("AC-3: a valid tree loads and stops at the App-ids check", () => {
    const r = run(() => {}, 0);
    const reason = expectConfigError(r);
    expect(reason).toBe("GitHub App ids not set in agents/scheduler.yaml");
    const names = readdirSync(join(r.agents, "standing")).filter((f) => f.endsWith(".md")).map((f) => `${f.slice(0, -3)}.json`).sort();
    expect(readdirSync(join(r.stateDir, "agents")).sort()).toEqual(names);
  }, 30_000);
});

describe("panelator-scheduler aws sso-expiry (spec 068 AC-2)", () => {
  const fixtureHome = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "aws-home");
  function sso(extra: string[], env: Record<string, string> = {}) {
    const root = mkdtempSync(join(tmpdir(), "bin-sso-"));
    const config = join(root, "config.json");
    writeFileSync(config, JSON.stringify({
      repo: "o/r", maintainer: "m", state_dir: join(root, "state"),
      app: { id: 1, installation_id: 1, private_key_path: join(root, "key.pem"), bot_login: "bot[bot]" },
      credentials: { dir: join(root, "credentials") }, telegram: { credentials_path: join(root, "telegram.json") },
    }));
    const clean: Record<string, string | undefined> = { ...process.env, HOME: fixtureHome, ...env };
    delete clean.AWS_PROFILE;
    return spawnSync(process.execPath, [bin, "aws", "sso-expiry", ...extra, "--config", config], { encoding: "utf8", timeout: 25_000, env: { ...clean, ...env } });
  }
  it("prints the cached expiry, none for a non-SSO profile, and exits 1 with a reason otherwise", () => {
    const ok = sso(["--profile", "panelator-delivery"]);
    expect([ok.status, ok.stdout.trim(), ok.stderr]).toEqual([0, "2099-01-01T00:00:00Z", ""]);
    expect(ok.stdout + ok.stderr).not.toContain("SSOSECRET");
    expect(sso([], { AWS_PROFILE: "legacy" }).stdout.trim()).toBe("2027-02-01T00:00:00Z");
    expect(sso(["--profile", "plain"]).stdout.trim()).toBe("none");
    const missing = sso(["--profile", "nope"]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("no profile nope in");
    expect(sso([]).status).toBe(1);
  }, 60_000);
});

describe("panelator-scheduler claude login-expiry (spec 118 AC-6)", () => {
  function run(output: string, exit = 0) {
    const root = mkdtempSync(join(tmpdir(), "bin-claude-"));
    const config = join(root, "config.json");
    writeFileSync(config, JSON.stringify({
      repo: "o/r", maintainer: "m", state_dir: join(root, "state"),
      app: { id: 1, installation_id: 1, private_key_path: join(root, "key.pem"), bot_login: "bot[bot]" },
      credentials: { dir: join(root, "credentials") }, telegram: { credentials_path: join(root, "telegram.json") },
    }));
    // A fake `claude` first on PATH: it answers `auth status --json` only.
    const fake = join(root, "claude");
    writeFileSync(join(root, "status.json"), output);
    writeFileSync(fake, `#!/bin/sh\n[ "$*" = "auth status --json" ] || exit 2\ncat '${join(root, "status.json")}'\nexit ${exit}\n`, { mode: 0o755 });
    const r = spawnSync(process.execPath, [bin, "claude", "login-expiry", "--config", config], { encoding: "utf8", timeout: 25_000, env: { ...process.env, PATH: `${root}:${process.env.PATH}` } });
    expect(existsSync(join(root, "credentials", "index.json"))).toBe(false);
    expect(r.stdout + r.stderr).not.toContain("example.invalid");
    return [r.status, r.stdout.trim(), r.stderr.trim()];
  }
  const status = (loggedIn: boolean, loginExpiresAt: string | null) => JSON.stringify({ loggedIn, loginExpiresAt, email: "someone@example.invalid" });
  it("prints the time, or exits 1 with the check's reason, and writes nothing", () => {
    expect(run(status(true, "2099-01-02T06:23:48.163Z"))).toEqual([0, "2099-01-02T06:23:48.163Z", ""]);
    // The real command exits 1 when logged out and still prints its object.
    expect(run(status(false, null), 1)).toEqual([1, "", "not logged in"]);
    expect(run(status(true, null))).toEqual([1, "", "login has no expiry"]);
    expect(run(status(true, "2026-01-01T00:00:00.000Z"))).toEqual([1, "", "login ended 2026-01-01T00:00:00.000Z"]);
    expect(run(status(true, "2099-01-01T00:00:00.000Z"), 1)).toEqual([1, "", "auth status unreadable"]);
    expect(run("boom", 3)).toEqual([1, "", "auth status unreadable"]);
  }, 90_000);
});

describe("panelator-scheduler aws-check and aws while AWS is off (spec 173 AC-2, AC-3)", () => {
  it("prints the reason and leaves no log line, notification or contact event", () => {
    const root = mkdtempSync(join(tmpdir(), "bin-aws-off-"));
    const config = join(root, "config.json");
    const paths = statePaths(join(root, "state"));
    writeFileSync(config, JSON.stringify({
      repo: "o/r", maintainer: "m", state_dir: paths.root,
      app: { id: 1, installation_id: 1, private_key_path: join(root, "key.pem"), bot_login: "bot[bot]" },
      credentials: { dir: join(root, "credentials") }, telegram: { credentials_path: join(root, "telegram.json") },
      aws: { profile: "panelator-delivery", account_id: "123456789012", region: "us-east-2" },
    }));
    // A fake `aws` first on PATH: the session has expired.
    writeFileSync(join(root, "aws"), "#!/bin/sh\necho 'The SSO session has expired' >&2\nexit 255\n", { mode: 0o755 });
    const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("AWS_")));
    Object.assign(env, { HOME: root, PATH: `${root}:${process.env.PATH}` });
    const run = (command: string) => spawnSync(process.execPath, [bin, command, "--config", config], { encoding: "utf8", timeout: 25_000, env });
    const reason = "aws sts get-caller-identity failed: The SSO session has expired";

    for (let i = 0; i < 3; i++) {
      const check = run("aws-check");
      expect(check.status, check.stderr).toBe(1);
      expect(check.stdout).toContain(`matches configuration (account 123456789012): no (${reason})`);
    }
    const status = run("aws");
    expect(status.stdout, status.stderr).toContain(`aws: off: ${reason}`);

    const lines = (file: string): Record<string, unknown>[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
    const log = lines(paths.serviceLog);
    expect(log.filter((l) => l.kind === "aws-off" || l.kind === "aws-on")).toEqual([]);
    expect(log.filter((l) => l.label === "aws-access")).toEqual([]);
    const events = existsSync(paths.events) ? readdirSync(paths.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => lines(join(paths.events, f))) : [];
    expect(events.filter((e) => e.kind === "maintainer.contact")).toEqual([]);
    const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");
    expect(JSON.parse(read(paths.telegramOutbox) || "[]")).toEqual([]);
    expect(read(paths.notifySent)).not.toContain("0:aws:aws-access");
  }, 120_000);
});

describe("panelator-scheduler commands on the bin's AWS context (spec 339 AC-2, AC-3, AC-4)", () => {
  const reason = "aws sts get-caller-identity failed: An error occurred (ExpiredToken)";

  /** A state directory with a cap of 100, an `aws` block with no console block, and the fake `aws` first on PATH. */
  function world() {
    const root = mkdtempSync(join(tmpdir(), "bin-aws-cmd-"));
    const paths = statePaths(join(root, "state"));
    const config = join(root, "config.json");
    writeFileSync(config, JSON.stringify({
      repo: "o/r", maintainer: "m", state_dir: paths.root,
      app: { id: 1, installation_id: 1, private_key_path: join(root, "key.pem"), bot_login: "bot[bot]" },
      credentials: { dir: join(root, "credentials") }, telegram: { credentials_path: join(root, "telegram.json") },
      aws: { profile: "panelator-delivery", account_id: ACCOUNT, region: "us-east-2" },
    }));
    const fx = join(root, "fx");
    const awsDir = join(root, "awsbin");
    for (const dir of [fx, awsDir, dirname(paths.parameters), dirname(paths.notifySent), dirname(paths.awsLedger), dirname(paths.actionsLog)]) mkdirSync(dir, { recursive: true });
    symlinkSync(fakeAwsCommand, join(awsDir, "aws"));
    writeFileSync(join(fx, "identity.json"), JSON.stringify({ Account: ACCOUNT }));
    writeFileSync(join(fx, "calls.log"), "");
    writeFileSync(paths.parameters, JSON.stringify({ aws_cap_usd: { value: 100, mode: "locked", set_by: "maintainer", at: new Date().toISOString() } }));
    const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("AWS_")));
    Object.assign(env, { HOME: root, FAKE_AWS_DIR: fx, PATH: `${awsDir}:${process.env.PATH}` });
    return {
      paths, fx,
      run: (...command: string[]) => spawnSync(process.execPath, [bin, ...command, "--config", config], { encoding: "utf8", timeout: 60_000, env }),
      calls: () => readFileSync(join(fx, "calls.log"), "utf8").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as string[]).slice(0, 2).join(" ")),
    };
  }

  const lines = (file: string): Record<string, any>[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");

  /** No `aws-access` notice was left. Spec 507 AC-2: an off refusal leaves no `aws-funds` notice either (see `expectNoFundsRequest`). */
  function expectNoAccessNotice(paths: StatePaths) {
    const log = lines(paths.serviceLog);
    expect(log.filter((l) => l.kind === "aws-off" || l.kind === "aws-on")).toEqual([]);
    expect(log.filter((l) => l.label === "aws-access")).toEqual([]);
    const events = existsSync(paths.events) ? readdirSync(paths.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => lines(join(paths.events, f))) : [];
    expect(events.filter((e) => e.kind === "maintainer.contact" && e.payload?.label === "aws-access")).toEqual([]);
    const outbox = JSON.parse(read(paths.telegramOutbox) || "[]") as { identity: string }[];
    expect(outbox.filter((e) => e.identity === "0:aws:aws-access")).toEqual([]);
    expect(Object.keys(JSON.parse(read(paths.notifySent) || "{}"))).not.toContain("0:aws:aws-access");
  }

  /** Spec 507 AC-2: no `aws-funds` notice in the log, the outbox or the sent record, and no `funds` contact. */
  function expectNoFundsRequest(paths: StatePaths) {
    const log = lines(paths.serviceLog);
    expect(log.filter((l) => l.label === "aws-funds")).toEqual([]);
    const events = existsSync(paths.events) ? readdirSync(paths.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => lines(join(paths.events, f))) : [];
    expect(events.filter((e) => e.kind === "maintainer.contact" && e.payload?.kind === "funds")).toEqual([]);
    const outbox = JSON.parse(read(paths.telegramOutbox) || "[]") as { identity: string }[];
    expect(outbox.filter((e) => e.identity.startsWith("0:aws:aws-funds"))).toEqual([]);
    expect(Object.keys(JSON.parse(read(paths.notifySent) || "{}")).filter((k) => k.startsWith("0:aws:aws-funds"))).toEqual([]);
  }

  it("AC-2: console deploy with AWS off prints the reason and leaves no aws-access notice", () => {
    const w = world();
    writeFileSync(join(w.fx, "fail-sts"), "");
    const r = w.run("console", "deploy");
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain(`aws is off: ${reason}`);
    expect(w.calls()).toEqual(["sts get-caller-identity"]);
    expectNoAccessNotice(w.paths);
    expectNoFundsRequest(w.paths);
  }, 90_000);

  it("AC-3: action undo of an aws_scale with AWS off prints the reason, changes no reservation and leaves no notice", async () => {
    const w = world();
    writeFileSync(join(w.fx, "fail-sts"), "");
    await writeLedger(w.paths, { reservations: [{
      id: "res-1", what: "a scalable thing", expected_monthly_usd: 0.1, why: "a reservation for the test", by: "test", at: new Date().toISOString(), released_at: null,
      scale: { kind: "lambda-concurrency", id: "panelator-thing", up: { expected_monthly_usd: 1, setting: { reserved_concurrency: 5 } }, down: { expected_monthly_usd: 0.1, setting: { reserved_concurrency: 0 } }, state: "down" },
    }] });
    const log = new ActionLog(w.paths.actionsLog, w.paths);
    const undo = { kind: "aws_scale", args: { reservation_id: "res-1", direction: "up" } };
    const row = await log.writePending({ agent: "infra-health", run_id: "run-1", kind: "aws_scale", args: { reservation_id: "res-1", direction: "down" }, why: "test", undo });
    await log.settle(row.id, "applied");
    const before = readFileSync(w.paths.awsLedger, "utf8");

    const r = w.run("action", "undo", row.id);
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain(`aws: off: ${reason}`);
    expect(readFileSync(w.paths.awsLedger, "utf8")).toBe(before);
    expect(w.calls()).toEqual(["sts get-caller-identity"]);
    expectNoAccessNotice(w.paths);
  }, 90_000);

  it("AC-4: a command that finds AWS on does not re-arm the service's notice", () => {
    const w = world();
    writeFileSync(join(w.fx, "fail-deploy"), "");
    const sent = new Date(Date.now() - 10 * 60_000).toISOString();
    writeFileSync(w.paths.notifySent, JSON.stringify({ "0:aws:aws-access": sent }));
    const r = w.run("console", "deploy");
    expect(r.status, r.stderr).toBe(1);
    expect(w.calls()).toContain("cloudformation deploy");
    expect(JSON.parse(readFileSync(w.paths.notifySent, "utf8"))["0:aws:aws-access"]).toBe(sent);
    expect(lines(w.paths.serviceLog).filter((l) => l.kind === "aws-on" || l.kind === "aws-off")).toEqual([]);
  }, 90_000);
});

describe("cred-exec for a provider: aws entry (spec 068 AC-1)", () => {
  const credExec = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "cred-exec.ts");
  const helpers = join(dirname(fileURLToPath(import.meta.url)), "helpers");
  async function world(opts: { aws?: boolean } = {}) {
    const { CredentialStore } = await import("../src/credentials/store.ts");
    const { defaultConfigPath } = await import("../src/config.ts");
    const root = mkdtempSync(join(tmpdir(), "credexec-aws-"));
    const store = new CredentialStore({ dir: join(root, "store"), systemdCreds: join(helpers, "fake-systemd-creds") });
    await store.writeSecret("aws-sso", "panelator-delivery\n", "maintainer");
    let yaml = readFileSync(defaultConfigPath, "utf8");
    if (opts.aws === false) yaml = yaml.replace(/^aws:[\s\S]*?(?=^decide:)/m, "");
    const config = join(root, "scheduler.yaml");
    writeFileSync(config, yaml + `\ncredentials:\n  dir: ${join(root, "store")}\n`);
    const fx = join(root, "fx");
    mkdirSync(fx);
    writeFileSync(join(fx, "identity.json"), JSON.stringify({ Account: "849692148420" }));
    writeFileSync(join(fx, "calls.log"), "");
    const awsDir = join(root, "awsbin");
    mkdirSync(awsDir);
    symlinkSync(join(helpers, "fake-aws"), join(awsDir, "aws"));
    const shim = join(root, "shim");
    mkdirSync(shim);
    writeFileSync(join(shim, "aws"), "#!/bin/sh\necho SHIM; exit 9\n", { mode: 0o755 });
    const env = { ...process.env, AWS_PROFILE: "leaky", FAKE_AWS_DIR: fx, PANELATOR_SYSTEMD_CREDS: join(helpers, "fake-systemd-creds"), PANELATOR_SHIM_DIR: shim, PATH: `${shim}:${awsDir}:${process.env.PATH}` };
    const exec = (...rest: string[]) => spawnSync(process.execPath, [credExec, "--config", config, "aws-sso", "--", ...rest], { encoding: "utf8", env, timeout: 25_000 });
    const calls = () => readFileSync(join(fx, "calls.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]);
    return { exec, calls, fx };
  }
  it("runs the call through src/aws/cli.ts with the stored profile and prints its JSON", async () => {
    const w = await world();
    const r = w.exec("aws", "sts", "get-caller-identity");
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(JSON.parse(r.stdout)).toEqual({ Account: "849692148420" });
    expect(r.stdout).toContain('\n  "Account"');
    expect(w.calls()).toEqual([["sts", "get-caller-identity", "--profile", "panelator-delivery", "--region", "us-east-2", "--output", "json"]]);
  }, 30_000);
  it("refuses another command, --profile/--region/--output, and a failing call prints the redacted error", async () => {
    const w = await world();
    expect(w.exec("ls")).toMatchObject({ status: 1, stderr: expect.stringContaining("cred-exec: aws-sso wraps aws only") });
    for (const a of [["--profile", "x"], ["--profile=x"], ["--region", "r"], ["--output=text"]]) {
      const r = w.exec("aws", "sts", "get-caller-identity", ...a);
      expect([r.status, r.stderr]).toEqual([1, "cred-exec: --profile, --region and --output are set by the scheduler\n"]);
    }
    expect(w.calls()).toEqual([]);
    writeFileSync(join(w.fx, "fail-sts"), "");
    const f = w.exec("aws", "sts", "get-caller-identity");
    expect(f.status).toBe(1);
    expect(f.stderr).toContain("cred-exec: aws sts get-caller-identity failed");
    expect(f.stderr).not.toContain("FAKESECRET123");
    expect(f.stdout).toBe("");
  }, 120_000);
  it("exits 1 with 'aws: off' when there is no aws block", async () => {
    const w = await world({ aws: false });
    expect(w.exec("aws", "sts", "get-caller-identity")).toMatchObject({ status: 1, stderr: "cred-exec: aws: off\n" });
    expect(w.calls()).toEqual([]);
  }, 30_000);
});

describe("bin/scheduler.ts on a full state volume (spec 114 AC-6, AC-7)", () => {
  it("AC-7: a space failure on the first state write exits 75 with one line and no stack", async () => {
    const { ensureStateDirs, statePaths } = await import("../src/state/paths.ts");
    const root = mkdtempSync(join(tmpdir(), "bin-test-"));
    const agents = join(root, "agents");
    cpSync(agentsDir, agents, { recursive: true });
    const stateDir = join(root, "state");
    await ensureStateDirs(statePaths(stateDir));
    const config = join(root, "config.json");
    writeFileSync(config, JSON.stringify({
      repo: "o/r", maintainer: "m", state_dir: stateDir,
      app: { id: 1, installation_id: 1, private_key_path: join(root, "key.pem"), bot_login: "bot[bot]" },
      credentials: { dir: join(root, "credentials") }, telegram: { credentials_path: join(root, "telegram.json") },
    }));
    const preload = join(dirname(fileURLToPath(import.meta.url)), "helpers", "enospc-fs.mjs");
    const r = spawnSync(process.execPath, ["--import", preload, bin, "--config", config, "--agents-dir", agents], { encoding: "utf8", timeout: 25_000, env: { ...process.env, HOME: root, PANELATOR_ENOSPC_ROOT: stateDir } });
    expect(r.status).toBe(75);
    const lines = r.stderr.trim().split("\n").filter((l) => !l.startsWith("service-log unwritten"));
    expect(lines.at(-1)).toMatch(/^panelator-scheduler: state volume full during start: ENOSPC/);
    expect(r.stderr).not.toMatch(/\n\s+at /);
  }, 30_000);

  it("AC-6: the gate comes after the registry and the Telegram credentials and before the first state write", () => {
    const src = readFileSync(bin, "utf8");
    const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i; };
    const gate = at("await waitForStateSpace(");
    expect(gate).toBeGreaterThan(at("registryActionsCheck(join(agentsRoot"));
    expect(gate).toBeGreaterThan(at("await telegramCredentials("));
    for (const later of ["await initializeAgents(", "await actionLog.markStalePending(", "app.refreshTokenFile(", "await waitForGithub(", "await startTelegram("]) expect(gate, later).toBeLessThan(at(later));
  });
});

describe("bin/scheduler.ts starting while GitHub is unreachable (spec 351)", () => {
  const helpers = join(dirname(fileURLToPath(import.meta.url)), "helpers");

  function service(mode: string, extra: string[] = [], pausedFor?: number) {
    const root = mkdtempSync(join(tmpdir(), "bin-gate-"));
    const stateDir = join(root, "state");
    mkdirSync(stateDir);
    writeFileSync(join(root, "mode"), mode);
    // A checkout on main with an https origin, and no other effect from git.
    writeFileSync(join(root, "git"), '#!/bin/sh\ncase "$*" in *symbolic-ref*) echo main;; *"remote get-url"*) echo https://github.com/o/r.git;; esac\n', { mode: 0o755 });
    // Nothing the service might start after `started` is the host's own.
    for (const name of ["claude", "systemctl", "systemd-run", "systemd-inhibit"]) writeFileSync(join(root, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    writeFileSync(join(root, "key.pem"), generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }));
    const config = join(root, "config.json");
    writeFileSync(config, JSON.stringify({
      repo: "o/r", maintainer: "m", state_dir: stateDir,
      app: { id: 1, installation_id: 1, private_key_path: join(root, "key.pem"), bot_login: "bot[bot]" },
      credentials: { dir: join(root, "credentials") }, telegram: { credentials_path: join(root, "telegram.json") },
      systemd: { scope: false, inhibit: false },
    }));
    const since = new Date(Date.now() - 3600_000).toISOString();
    if (pausedFor !== undefined) writeFileSync(join(stateDir, "host.json"), JSON.stringify({ paused: { since, cause: "EAI_AGAIN", probes: 3, next_probe_at: new Date(Date.now() + pausedFor).toISOString(), notified: false }, last_seen_at: null, downtime: [], started_at: since }));
    const child = spawn(process.execPath, ["--import", join(helpers, "github-preload.mjs"), bin, "--config", config, ...extra], { env: { ...process.env, HOME: root, PATH: `${root}:${process.env.PATH}`, PANELATOR_NET_DIR: root }, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (c) => { stderr += c; });
    const exit = new Promise<{ code: number | null; signal: string | null }>((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
    const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");
    const records = (): Record<string, any>[] => read(join(stateDir, "log", "service.jsonl")).split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const kinds = () => records().map((r) => r.kind);
    const requests = () => read(join(root, "requests")).split("\n").filter(Boolean);
    const until = async (what: () => boolean) => {
      const end = Date.now() + 20_000;
      while (!what()) {
        if (child.exitCode !== null || Date.now() > end) throw new Error(`not reached; exit ${child.exitCode}; ${stderr}; ${JSON.stringify(records())}`);
        await new Promise((r) => setTimeout(r, 25));
      }
    };
    const state = () => JSON.parse(read(join(stateDir, "host.json")));
    return { root, child, exit, records, kinds, requests, until, state, since, stderr: () => stderr, setMode: (m: string) => writeFileSync(join(root, "mode"), m) };
  }

  const stopped = async (s: ReturnType<typeof service>, signal: "SIGTERM" | "SIGINT") => {
    const at = Date.now();
    s.child.kill(signal);
    expect(await s.exit).toEqual({ code: 0, signal: null });
    expect(Date.now() - at).toBeLessThan(5_000);
    expect(s.kinds()).not.toContain("started");
    expect(s.kinds()).not.toContain("host-resumed");
  };

  it.each([["SIGTERM", []], ["SIGINT", ["--once"]]] as const)("waits visibly and exits 0 on %s during the backoff, keeping the pause", async (signal, extra) => {
    const s = service("down", [...extra]);
    try {
      await s.until(() => s.kinds().includes("start-waiting"));
      expect(s.records().find((r) => r.kind === "start-waiting")).toMatchObject({ operation: "host-probe", cause: "EAI_AGAIN", probes: 1 });
      expect(s.kinds()).not.toContain("tick");
      expect(s.requests()).toEqual(["HEAD github.com/"]);
      await stopped(s, signal);
      expect(s.state()).toMatchObject({ paused: { cause: "EAI_AGAIN" }, downtime: [] });
    } finally { s.child.kill("SIGKILL"); }
  }, 30_000);

  it("exits 0 on a stop while a request is outstanding", async () => {
    const s = service("hang");
    try {
      await s.until(() => s.requests().length > 0);
      await stopped(s, "SIGTERM");
    } finally { s.child.kill("SIGKILL"); }
  }, 30_000);

  it("resumes when GitHub answers: bootstrap, scope check, then one `started` with its predecessor", async () => {
    const s = service("down", [], 8_000);
    try {
      await s.until(() => s.kinds().includes("start-waiting"));
      expect(s.kinds()).not.toContain("started");
      s.setMode("up");
      await s.until(() => s.kinds().includes("started"));
      const kinds = s.kinds();
      expect(kinds.filter((k) => k === "started")).toHaveLength(1);
      expect(kinds.indexOf("host-resumed")).toBeLessThan(kinds.indexOf("started"));
      expect(s.records().filter((r) => r.kind === "contact-scope")).toEqual([]);
      expect(s.records().find((r) => r.kind === "started")).toMatchObject({ previous: "unclean" });
      const sent = s.requests();
      const at = (request: string) => sent.indexOf(request);
      const token = at("POST api.github.com/app/installations/1/access_tokens");
      expect(token).toBeGreaterThan(-1);
      expect(at("GET api.github.com/app")).toBeGreaterThan(token);
      expect(at("GET api.github.com/app/installations")).toBeGreaterThan(at("GET api.github.com/app"));
      expect(s.state().downtime).toContainEqual(expect.objectContaining({ reason: "host", from: s.since }));
      expect(s.state().started_at).toBeDefined();
    } finally { s.child.kill("SIGKILL"); }
  }, 40_000);

  it("a refused token is logged as a start failure and ends the process as before", async () => {
    const s = service("deny");
    try {
      expect(await s.exit).toEqual({ code: 1, signal: null });
      expect(s.records().filter((r) => r.kind === "start-failed")).toEqual([expect.objectContaining({ operation: "token", cause: "HTTP 401" })]);
      expect(s.kinds()).not.toContain("started");
      expect(s.kinds()).not.toContain("host-paused");
    } finally { s.child.kill("SIGKILL"); }
  }, 30_000);

  it("--check-auth has no startup wait and adds no record", async () => {
    const s = service("deny", ["--check-auth"]);
    try {
      expect((await s.exit).code).toBe(1);
      for (const kind of ["start-waiting", "start-failed", "started", "host-paused"]) expect(s.kinds()).not.toContain(kind);
    } finally { s.child.kill("SIGKILL"); }
  }, 60_000);
});
