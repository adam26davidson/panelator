import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyAction, loadActionLevels, registryActionsCheck, KINDS, type ActionContext } from "../src/actions/index.ts";
import { ActionLog } from "../src/actions/log.ts";
import { undoAction } from "../src/actions/undo.ts";
import { agentsDir, defaultConfigPath, loadConfig } from "../src/config.ts";
import { loadCatalogue, profileNames } from "../src/credentials/catalogue.ts";
import { validate } from "../src/schema/validate.ts";
import { awsCli } from "../src/aws/cli.ts";
import { expiryEvents, runCheck, type CheckContext } from "../src/credentials/check.ts";
import { credCommand } from "../src/credentials/commands.ts";
import { appPrivateKey, appPrivateKeySource, CredentialStore } from "../src/credentials/store.ts";
import { createAppClient } from "../src/github/auth.ts";
import { loadParameterDefinitions } from "../src/parameters/definitions.ts";
import { ParameterStore } from "../src/parameters/store.ts";
import { loadRegistry } from "../src/standing/registry.ts";
import { EVENT_NAMES } from "../src/standing/events.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { fakeTelegram } from "./helpers/fake-telegram.ts";
import { appRouteSignedBy, mockGitHub, type Route } from "./helpers/mock-github.ts";

const fake = join(dirname(fileURLToPath(import.meta.url)), "helpers", "fake-systemd-creds");
const genKey = () => {
  const k = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  return { priv: k.privateKey, pub: k.publicKey };
};
const keys = genKey();
const other = genKey();
const bodyLine = (pem: string) => pem.split("\n")[2];
const APP_ID = 4242;
const TOKEN = "123456:SECRET-bot-token-value";
const TELEGRAM_SECRET = JSON.stringify({ bot_token: TOKEN, chat_id: 5 });
const known = () => ({ profiles: profileNames(agentsDir), agents: Object.keys(loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")))) });
const repoCatalogue = () => loadCatalogue(join(agentsDir, "credentials.yaml"), known());
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { delete process.env.FAKE_SYSTEMD_CREDS_FAIL; while (closers.length) await closers.pop()!(); });

async function setup(routes?: Route[], withTelegram = false) {
  const root = mkdtempSync(join(tmpdir(), "cred-"));
  const store = new CredentialStore({ dir: join(root, "store"), systemdCreds: fake });
  const paths = statePaths(join(root, "state"));
  await ensureStateDirs(paths);
  const log = new ActionLog(paths.actionsLog, paths);
  const parameters = new ParameterStore(paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), { slots: 1 } as never, {}));
  const app = { id: APP_ID, installation_id: 7, private_key_path: join(root, "path.pem"), bot_login: "bot" };
  writeFileSync(app.private_key_path, other.priv);
  const tgFile = join(root, "telegram.json");
  writeFileSync(tgFile, TELEGRAM_SECRET);
  const gh = mockGitHub(routes ?? [appRouteSignedBy(keys.pub, APP_ID, "panelator-pipeline")]);
  const tg = withTelegram ? await fakeTelegram() : undefined;
  if (tg) closers.push(() => tg.close());
  // Spec 118 AC-6: the status seam, so no test runs the real `claude`.
  const probe: CheckContext = { store, app, fetch: gh.fetch, now: () => new Date(), telegramBaseUrl: tg?.url, claudeAuthStatus: async () => JSON.stringify({ loggedIn: true, loginExpiresAt: "2099-01-01T00:00:00.000Z" }) };
  const catalogue = repoCatalogue();
  const ctx: ActionContext = {
    paths, parameters, log, levels: loadActionLevels(join(agentsDir, "actions.yaml")), now: () => new Date(),
    gh: { rerunWorkflowRun: async () => {}, cancelWorkflowRun: async () => {} },
    credentials: { store, catalogue, probe, configPaths: { "github-app-key": app.private_key_path, "telegram-bot": tgFile } },
  };
  const cred = (verb: string, name: string | undefined, stdin = "") => credCommand(verb, name, { ctx, readStdin: async () => stdin });
  return { root, store, paths, log, app, gh, tg, probe, catalogue, ctx, cred, tgFile };
}
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const entry = (c: Record<string, ReturnType<typeof repoCatalogue>[string]>, n: string) => c[n];

// Spec 487 (issue #1450): the cases start child processes one after another (the fake systemd-creds, the shim, cred-exec);
// a busy host needs more than the 5000 ms default.
vi.setConfig({ testTimeout: 60_000 });

describe("catalogue (AC-1, AC-8)", () => {
  it("loads the repository file with the two forms of check and validates against the schema", () => {
    const c = repoCatalogue();
    expect(Object.keys(c)).toEqual(["github-app-key", "telegram-bot", "aws-sso", "claude-login", "console-github-oauth"]);
    expect(c["github-app-key"].check).toEqual({ builtin: "github-app" });
    expect(c["telegram-bot"].check).toEqual({ builtin: "telegram-get-me" });
    expect(c["aws-sso"].check).toBe("aws sts get-caller-identity");
    expect(c["aws-sso"]).toMatchObject({ provider: "aws", used_by: ["infra-health"], wrapper: { command: "aws", env: "AWS_PROFILE" }, expiry: { probe: "panelator-scheduler aws sso-expiry" }, renew: "manual" });
    expect(c["aws-sso"].access).toEqual(["sts:GetCallerIdentity", "ce:GetCostAndUsage", "lambda:PutFunctionConcurrency", "cloudfront:GetDistributionConfig", "cloudfront:UpdateDistribution", "dynamodb:UpdateTable", "the statements of `console/infra/pipeline-policy.json` (deploying, checking and destroying the maintainer console, spec 129)"]);
    expect(validate("credential-catalogue", parse(readFileSync(join(agentsDir, "credentials.yaml"), "utf8"))).ok).toBe(true);
    expect(c["github-app-key"].setup.at(-1) + c["github-app-key"].setup.join("")).toContain("cred set github-app-key <");
  });
  const mutate = (fn: (e: any[]) => void) => {
    const entries = parse(readFileSync(join(agentsDir, "credentials.yaml"), "utf8")) as any[];
    fn(entries);
    const p = join(mkdtempSync(join(tmpdir(), "cat-")), "credentials.yaml");
    writeFileSync(p, stringify(entries));
    return () => loadCatalogue(p, known());
  };
  it.each([
    ["a string check on a wrapper: none entry", (e: any[]) => { e[0].check = "gh api /app"; }, /github-app-key: .*wrapper: none/],
    ["a builtin check on a wrapped entry", (e: any[]) => { e[2].check = { builtin: "github-app" }; }, /aws-sso: .*wrapper/],
    ["a builtin the code does not implement", (e: any[]) => { e[0].check = { builtin: "nope" }; }, /github-app-key/],
    ["an unknown key", (e: any[]) => { e[1].extra = 1; }, /telegram-bot/],
    ["a missing required key", (e: any[]) => { delete e[1].purpose; }, /telegram-bot/],
    ["a command wrapped twice", (e: any[]) => { e.push({ ...e[2], name: "aws-other" }); }, /aws-other: .*already wrapped by aws-sso/],
    ["a used_by naming nothing", (e: any[]) => { e[2].used_by = ["nobody"]; }, /aws-sso: .*nobody/],
    ["scheduler on a wrapped entry", (e: any[]) => { e[2].used_by = ["scheduler"]; }, /aws-sso: used_by scheduler is only for a wrapper: none entry/],
  ])("fails loading for %s", (_n, fn, re) => {
    expect(mutate(fn)).toThrow(re);
  });
  it("spec 208 AC-1: no setup or renew_steps step of the repository catalogue carries its own number", () => {
    const c = repoCatalogue();
    for (const e of Object.values(c))
      for (const step of [...e.setup, ...(e.renew_steps ?? [])]) expect(step).not.toMatch(/^\s*\d+\.\s/);
  });
  it("spec 208 AC-3: a numbered setup or renew_steps step does not load; a number elsewhere in a step does", () => {
    const rule = "a setup or renew_steps step carries no number of its own; the scheduler numbers the steps";
    expect(mutate((e) => { e[1].setup[0] = "1. x"; })).toThrow(`credentials.yaml: telegram-bot: ${rule}`);
    expect(mutate((e) => { e[2].renew_steps[1] = " 2. x"; })).toThrow(`credentials.yaml: aws-sso: ${rule}`);
    expect(mutate((e) => { e[0].setup.push("Run x on port 2. Then y", "Use region us-east-2."); e[2].renew_steps.push("Use region us-east-2."); })).not.toThrow();
  });
  it("loads an optional renew_steps list (spec 068 AC-2) and rejects an empty one", () => {
    const c = repoCatalogue();
    expect(c["aws-sso"].renew_steps?.[0]).toContain("aws sso login --sso-session default");
    expect(c["aws-sso"].renew_steps?.[1]).toContain("cred check aws-sso");
    expect(c["github-app-key"].renew_steps).toBeUndefined();
    expect(mutate((e) => { e[2].renew_steps = []; })).toThrow(/aws-sso/);
    expect(mutate((e) => { e[2].renew_steps = ["x"]; })).not.toThrow();
  });
  it("describes the index", async () => {
    const t = await setup();
    await t.store.writeSecret("github-app-key", keys.priv, "maintainer");
    expect(validate("credential-index", await t.store.readIndex()).ok).toBe(true);
  });
});

describe("the github-app probe (AC-2)", () => {
  it("is ok for the stored key with exactly one GET /app, no token.json, and ignores the configured path", async () => {
    const t = await setup();
    await t.store.writeSecret("github-app-key", keys.priv, "maintainer");
    const r = await runCheck(entry(t.catalogue, "github-app-key"), t.probe);
    expect(r).toEqual({ status: "ok" });
    expect(t.gh.calls.map((c) => `${c.method} ${c.url}`)).toEqual(["GET /app"]);
    expect(t.gh.unmatched).toEqual([]);
    expect(() => statSync(t.paths.token)).toThrow();
    const index = await t.store.readIndex();
    expect(index["github-app-key"].last_check).toBe("ok");
    expect(index["github-app-key"].last_checked_at).not.toBeNull();
  });
  it("leaves an existing token.json byte for byte and mtime unchanged", async () => {
    const t = await setup();
    writeFileSync(t.paths.token, '{"token":"x","expires_at":"2099-01-01T00:00:00Z"}');
    const before = [readFileSync(t.paths.token, "utf8"), statSync(t.paths.token).mtimeMs];
    await t.store.writeSecret("github-app-key", keys.priv, "maintainer");
    await runCheck(entry(t.catalogue, "github-app-key"), t.probe);
    expect([readFileSync(t.paths.token, "utf8"), statSync(t.paths.token).mtimeMs]).toEqual(before);
  });
  it.each([["garbage", "not a key"], ["a truncated PEM", keys.priv.slice(0, 120)], ["a public key", keys.pub]])("fails %s as key does not parse", async (_n, text) => {
    const t = await setup();
    await t.store.writeSecret("github-app-key", text, "maintainer");
    expect(await runCheck(entry(t.catalogue, "github-app-key"), t.probe)).toEqual({ status: "failed", reason: "key does not parse" });
    expect(t.gh.calls).toEqual([]);
  });
  it("fails a key GitHub refuses, a wrong App id and a 5xx, with no key text in the reason", async () => {
    const t = await setup();
    await t.store.writeSecret("github-app-key", other.priv, "maintainer");
    expect(await runCheck(entry(t.catalogue, "github-app-key"), t.probe)).toEqual({ status: "failed", reason: "GitHub refused the JWT (401)" });
    const wrong = await setup([appRouteSignedBy(keys.pub, APP_ID, "s", 999)]);
    await wrong.store.writeSecret("github-app-key", keys.priv, "maintainer");
    expect(await runCheck(entry(wrong.catalogue, "github-app-key"), wrong.probe)).toEqual({ status: "failed", reason: `key belongs to App 999, configured App is ${APP_ID}` });
    const down = await setup([{ method: "GET", path: /^\/app$/, reply: () => ({ status: 503, body: { message: "down" } }) }]);
    await down.store.writeSecret("github-app-key", keys.priv, "maintainer");
    const r = await runCheck(entry(down.catalogue, "github-app-key"), down.probe);
    expect(r.status === "failed" && r.reason).toContain("503");
    for (const x of [t, wrong, down]) expect(JSON.stringify(await x.store.readIndex())).not.toContain(bodyLine(keys.priv));
  });
});

describe("cred set and cred check (AC-3, AC-5, AC-10, AC-11)", () => {
  it("reports ok and exits 0 for the right key; the row is applied with args { name } only", async () => {
    const t = await setup();
    const out = await t.cred("set", "github-app-key", keys.priv);
    expect(out).toEqual({ lines: ["github-app-key: check ok"], exitCode: 0 });
    const index = (await t.store.readIndex())["github-app-key"];
    expect(index.set_by).toBe("maintainer");
    expect(index.last_check).toBe("ok");
    const rows = await t.log.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agent: "maintainer", kind: "cred_set", args: { name: "github-app-key" }, status: "applied", undo: null });
    expect(rows[0].reason).toBeUndefined();
  });
  it("stores a key GitHub refuses, prints the failure and the setup steps and exits 1 (the row is still applied)", async () => {
    const t = await setup();
    const out = await t.cred("set", "github-app-key", other.priv);
    expect(out.exitCode).toBe(1);
    expect(out.lines[0]).toBe("github-app-key: check failed: GitHub refused the JWT (401)");
    // Spec 208 AC-2: the printed steps are numbered from 1; the catalogue's own steps carry no number.
    expect(out.lines.slice(1)).toEqual(t.catalogue["github-app-key"].setup.map((s, i) => `${i + 1}. ${s}`));
    expect(out.lines[1]).toMatch(/^1\. Open the App's settings on GitHub/);
    expect((await t.store.readIndex())["github-app-key"].last_check).toBe("failed: GitHub refused the JWT (401)");
    expect(await t.store.readSecret("github-app-key")).toBe(other.priv);
    expect((await t.log.list())[0].status).toBe("applied");
    expect((await t.cred("check", "github-app-key")).exitCode).toBe(1);
  });
  it("refuses an unknown credential, a standing agent and an unreadable import; a failing store is a failed row", async () => {
    const t = await setup();
    expect((await t.cred("set", "nope", "x")).exitCode).toBe(1);
    const req = (agent: string, kind: string, name: string) => applyAction(t.ctx, { agent, run_id: "r", kind, args: { name }, why: "A reason that is long enough" }, agent === "maintainer" ? "maintainer" : [kind]);
    expect((await req("test", "cred_set", "github-app-key"))).toMatchObject({ status: "refused", reason: "maintainer only" });
    expect(await req("maintainer", "cred_set", "nope")).toMatchObject({ status: "refused", reason: "unknown credential nope" });
    t.ctx.credentials!.configPaths["github-app-key"] = join(t.root, "missing.pem");
    expect(await req("maintainer", "cred_import", "github-app-key")).toMatchObject({ status: "refused", reason: `cannot read ${join(t.root, "missing.pem")}` });
    process.env.FAKE_SYSTEMD_CREDS_FAIL = "1";
    const out = await t.cred("set", "github-app-key", keys.priv);
    expect(out.exitCode).toBe(1);
    const row = (await t.log.list()).at(-1)!;
    expect(row.status).toBe("failed");
    expect(row.reason).toContain("systemd-creds");
    expect(await t.store.readIndex()).toEqual({});
    expect(JSON.stringify(await t.log.list())).not.toContain(bodyLine(keys.priv));
  });
  it("writes one row per credential for check, import and remove, and none for list; undo of a cred row is refused", async () => {
    const t = await setup(undefined, true);
    t.probe.telegramBaseUrl = t.tg!.url;
    await t.cred("set", "github-app-key", keys.priv);
    await t.cred("set", "telegram-bot", TELEGRAM_SECRET);
    const before = (await t.log.list()).length;
    await t.cred("list", undefined);
    expect((await t.log.list()).length).toBe(before);
    const checked = await t.cred("check", undefined);
    expect(checked.exitCode).toBe(0);
    expect(checked.lines).toContain("aws-sso: check skipped: aws: off: no aws block in agents/scheduler.yaml");
    expect(checked.lines).toContain("console-github-oauth: check skipped: console sign-in is not configured");
    expect((await t.store.readIndex())["aws-sso"]).toBeUndefined();
    writeFileSync(t.ctx.credentials!.configPaths["github-app-key"], keys.priv);
    const imported = await t.cred("import", undefined);
    expect(imported.exitCode).toBe(0);
    expect(imported.lines.join("\n")).toContain(`${t.ctx.credentials!.configPaths["github-app-key"]}: safe to delete after the service has restarted; the scheduler tells you once while it remains`);
    expect(imported.lines.join("\n")).toContain(`${t.ctx.credentials!.configPaths["telegram-bot"]}: safe to delete after the service has restarted; the scheduler tells you once while it remains`);
    expect(imported.lines.join("\n")).not.toContain("still read by the Telegram poller");
    expect((await t.store.readIndex())["github-app-key"].set_by).toBe("import");
    expect((await t.cred("remove", "telegram-bot")).lines).toEqual(["telegram-bot: removed"]);
    expect((await t.store.readIndex())["telegram-bot"]).toBeUndefined();
    const rows = await t.log.list();
    expect(rows.map((r) => r.kind)).toEqual(["cred_set", "cred_set", "cred_check", "cred_check", "cred_check", "cred_check", "cred_check", "cred_import", "cred_import", "cred_remove"]);
    for (const r of rows) expect(r).toMatchObject({ agent: "maintainer", args: { name: expect.any(String) }, status: "applied", undo: null });
    for (const r of rows) expect(Object.keys(r.args)).toEqual(["name"]);
    const undone = await undoAction(t.ctx, rows[0].id, "maintainer");
    expect(undone.status).toBe("refused");
    expect(undone.reason).toBe("action is not undoable");
    expect(registryActionsCheck(join(agentsDir, "actions.yaml")).sort()).toEqual(Object.keys(KINDS).sort());
  });
});

describe("the telegram-get-me probe (AC-4)", () => {
  it("is ok for getMe, unauthorized on 401, failed otherwise, and fails a secret of another shape", async () => {
    const t = await setup(undefined, true);
    const e = entry(t.catalogue, "telegram-bot");
    await t.store.writeSecret("telegram-bot", TELEGRAM_SECRET, "maintainer");
    expect(await runCheck(e, t.probe)).toEqual({ status: "ok" });
    t.tg!.fail("getMe", 401);
    expect(await runCheck(e, t.probe)).toEqual({ status: "failed", reason: "unauthorized" });
    t.tg!.fail("getMe", 500);
    const r = await runCheck(e, t.probe);
    expect(r.status).toBe("failed");
    await t.store.writeSecret("telegram-bot", "not json", "maintainer");
    expect(await runCheck(e, t.probe)).toEqual({ status: "failed", reason: "secret is not { bot_token, chat_id }" });
    await t.store.writeSecret("telegram-bot", TELEGRAM_SECRET, "maintainer");
    await runCheck(e, t.probe);
    expect(JSON.stringify(await t.store.readIndex())).not.toContain(TOKEN);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
  it("says unauthorized only for a Bot API 401; another body is a connection failure (spec 160 AC-1)", async () => {
    const t = await setup(undefined, true);
    const e = entry(t.catalogue, "telegram-bot");
    await t.store.writeSecret("telegram-bot", TELEGRAM_SECRET, "maintainer");
    const expectFailed = async (reason: string) => {
      const r = await runCheck(e, t.probe);
      expect(r).toEqual({ status: "failed", reason });
      const index = await t.store.readIndex();
      expect(index["telegram-bot"].last_check).toBe(`failed: ${reason}`);
      expect(JSON.stringify([r, index])).not.toContain(TOKEN);
    };
    const html = "<html><body>Sign in to this network</body></html>";
    const cases: [number, string | undefined, string][] = [
      [401, undefined, "unauthorized"],
      [401, html, "connection failed (HTTP 401, not a Bot API response)"],
      [401, "{}", "connection failed (HTTP 401, not a Bot API response)"],
      [404, html, "connection failed (HTTP 404, not a Bot API response)"],
      [502, html, "connection failed (HTTP 502, not a Bot API response)"],
      [404, undefined, "404"],
      [500, undefined, "500"],
    ];
    for (const [code, body, reason] of cases) {
      t.tg!.fail("getMe", code, 1, body);
      await expectFailed(reason);
    }
    // A port that was bound and then released has no listener, so fetch throws.
    const gone = await fakeTelegram();
    await gone.close();
    t.probe.telegramBaseUrl = gone.url;
    await expectFailed("connection failed");
  });
});

describe("the store (AC-7)", () => {
  it("encrypts, keeps the secret out of the index, the logs and the state directory, and creates the directory 0700", async () => {
    const t = await setup();
    await t.cred("set", "github-app-key", keys.priv);
    await t.cred("check", "github-app-key");
    expect(statSync(t.store.dir).mode & 0o777).toBe(0o700);
    expect(readFileSync(join(t.store.dir, "github-app-key.cred"), "utf8")).not.toContain(bodyLine(keys.priv));
    expect(readFileSync(join(t.store.dir, "index.json"), "utf8")).not.toContain(bodyLine(keys.priv));
    for (const f of walk(t.paths.root ?? dirname(t.paths.actionsLog))) expect(readFileSync(f, "utf8")).not.toContain(bodyLine(keys.priv));
  });
  it("loads the credentials block with defaults and rejects an unknown key or warn_days under 1", () => {
    const p = join(mkdtempSync(join(tmpdir(), "cfg-")), "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    writeFileSync(p, base);
    expect(loadConfig(p).credentials).toEqual({ dir: expect.stringMatching(/^\/.*\/credentials$/), warn_days: 7 });
    writeFileSync(p, base + "credentials: {dir: /x/y, warn_days: 3}\n");
    expect(loadConfig(p).credentials).toEqual({ dir: "/x/y", warn_days: 3 });
    for (const block of ["credentials: {warn_days: 0}", "credentials: {extra: 1}"]) { writeFileSync(p, base + block); expect(() => loadConfig(p)).toThrow(/credentials/); }
    expect(loadConfig(defaultConfigPath).credentials.warn_days).toBe(7);
  });
});

describe("the App key at start-up (AC-9)", () => {
  it("reads the store once set, never the path, and signs with it", async () => {
    const t = await setup();
    const cfg = { app: { ...t.app, private_key_path: join(t.root, "does-not-exist.pem") } };
    await expect(appPrivateKey(cfg, t.store)).rejects.toThrow(/does-not-exist/);
    await t.store.writeSecret("github-app-key", keys.priv, "maintainer");
    expect(await appPrivateKey(cfg, t.store)).toBe(keys.priv);
    expect((await appPrivateKeySource(cfg, t.store)).source).toBe("store");
    const withPath = { app: t.app };
    const key = await appPrivateKey(withPath, t.store);
    expect(await createAppClient(t.app, key, t.gh.fetch).botLogin()).toBe("panelator-pipeline[bot]");
  });
  it("reads the path while the index has no entry, and fails with the credential name and no key text when the blob will not decrypt", async () => {
    const t = await setup();
    expect(await appPrivateKey({ app: t.app }, t.store)).toBe(other.priv);
    await t.store.writeSecret("github-app-key", keys.priv, "maintainer");
    process.env.FAKE_SYSTEMD_CREDS_FAIL = "1";
    const err = await appPrivateKey({ app: t.app }, t.store).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/github-app-key/);
    expect((err as Error).message).toMatch(/cred set/);
    expect((err as Error).message).not.toContain(bodyLine(keys.priv));
  });
});

describe("the claude-login credential (spec 118 AC-6)", () => {
  const LATER = "2099-01-01T00:00:00.000Z";
  const PAST = "2026-01-01T00:00:00.000Z";
  const status = (loggedIn: boolean, loginExpiresAt: string | null) => async () => JSON.stringify({ loggedIn, loginExpiresAt, email: "someone@example.invalid", orgName: "Some Org" });
  const unreadable: (() => Promise<string>)[] = [async () => { throw new Error("failed"); }, async () => "not json", async () => "[]"];
  const check = async (t: Awaited<ReturnType<typeof setup>>, claudeAuthStatus: () => Promise<string>) => {
    const result = await runCheck(t.catalogue["claude-login"]!, { ...t.probe, claudeAuthStatus });
    return { result, index: (await t.store.readIndex())["claude-login"] };
  };

  it("is in the repository catalogue with its builtin and steps", () => {
    const e = repoCatalogue()["claude-login"]!;
    expect(e).toMatchObject({ provider: "anthropic", used_by: ["scheduler"], wrapper: "none", check: { builtin: "claude-auth-status" }, renew: "manual", expiry: { probe: "panelator-scheduler claude login-expiry" } });
    expect(e.access).toEqual(["the maintainer's Claude subscription, through the claude CLI's login on the laptop"]);
    for (const steps of [e.setup, e.renew_steps!]) {
      expect(steps.join(" ")).toContain("claude auth login");
      expect(steps.join(" ")).toContain("cred check claude-login");
      expect(steps).toHaveLength(3);
    }
  });
  it("writes no entry from an empty index unless the status says logged in", async () => {
    const t = await setup();
    expect(await check(t, status(false, null))).toEqual({ result: { status: "failed", reason: "not logged in" }, index: undefined });
    for (const s of unreadable) expect(await check(t, s)).toEqual({ result: { status: "failed", reason: "auth status unreadable" }, index: undefined });
  });
  it("records an ended login with its time", async () => {
    const t = await setup();
    const { result, index } = await check(t, status(true, PAST));
    expect(result).toEqual({ status: "failed", reason: `login ended ${PAST}` });
    expect(index).toMatchObject({ expires_at: PAST, last_check: `failed: login ended ${PAST}` });
  });
  it("writes the entry of a working login, with no blob and nothing else of the status, then follows later statuses", async () => {
    const t = await setup();
    expect((await t.cred("list", undefined)).lines).toContain("claude-login: missing, expiry probe, last check never");
    const { result, index } = await check(t, status(true, LATER));
    expect(result).toEqual({ status: "ok" });
    expect(index).toEqual({ name: "claude-login", created_at: expect.any(String), set_by: "maintainer", expires_at: LATER, last_checked_at: expect.any(String), last_check: "ok" });
    expect(statSync(t.store.dir).mode & 0o777).toBe(0o700);
    expect(existsSync(join(t.store.dir, "claude-login.cred"))).toBe(false);
    expect(readFileSync(join(t.store.dir, "index.json"), "utf8")).not.toMatch(/example\.invalid|Some Org/);
    expect((await t.cred("list", undefined)).lines).toContain(`claude-login: set, expiry ${LATER}, last check ok`);
    expect((await check(t, unreadable[0]!)).index).toMatchObject({ expires_at: LATER, last_check: "failed: auth status unreadable" });
    expect((await check(t, status(false, null))).index).toMatchObject({ created_at: index!.created_at, expires_at: null, last_check: "failed: not logged in" });
  });
  it("refuses `cred set`, and `cred remove` drops only the entry until the next passing check", async () => {
    const t = await setup();
    await check(t, status(true, LATER));
    const before = await t.store.readIndex();
    let read = false;
    const out = await credCommand("set", "claude-login", { ctx: t.ctx, readStdin: async () => { read = true; return "x"; } });
    expect(out.exitCode).toBe(1);
    expect(out.lines.join("\n")).toMatch(/held by the `claude` CLI.*claude auth login/);
    expect(read).toBe(false);
    expect(await t.store.readIndex()).toEqual(before);
    expect(existsSync(join(t.store.dir, "claude-login.cred"))).toBe(false);
    expect(await t.cred("remove", "claude-login")).toEqual({ lines: ["claude-login: removed"], exitCode: 0 });
    expect((await t.store.readIndex())["claude-login"]).toBeUndefined();
    expect((await check(t, status(true, LATER))).index).toMatchObject({ expires_at: LATER });
  });
});

// ---- spec 099 AC-2: shims and cred-exec ----
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { runThroughShim, writeShims } from "../src/credentials/shims.ts";
import { stageEnv } from "../src/runner/credentials.ts";
import { buildCredentialCheckInput } from "../src/standing/credential-check-input.ts";

const helpers = join(dirname(fileURLToPath(import.meta.url)), "helpers");
const testCataloguePath = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "test-catalogue.yaml");
const testCatalogue = () => loadCatalogue(testCataloguePath, known());
const binDir = join(dirname(fileURLToPath(import.meta.url)), "..", "bin");

async function shimEnv(secret = "S3CRET-fake-value") {
  const root = mkdtempSync(join(tmpdir(), "shim-"));
  const store = new CredentialStore({ dir: join(root, "store"), systemdCreds: fake });
  await store.writeSecret("fake-token", secret, "maintainer");
  const state = join(root, "state");
  mkdirSync(state);
  const config = join(root, "scheduler.yaml");
  writeFileSync(config, readFileSync(defaultConfigPath, "utf8") + `\ncredentials:\n  dir: ${join(root, "store")}\n`);
  const runDir = join(root, "run");
  mkdirSync(runDir);
  const shimDir = await writeShims(runDir, Object.values(testCatalogue()), { configPath: config, binDir, cataloguePath: testCataloguePath });
  const env = { ...process.env, PANELATOR_SYSTEMD_CREDS: fake, PATH: `${shimDir}:${helpers}:${process.env.PATH}` };
  return { root, state, shimDir: shimDir!, env, runDir };
}

describe("shims (spec 099 AC-2)", () => {
  it("rejects a wrapper command with a slash and writes no shim for a run without credentials", async () => {
    const entries = parse(readFileSync(testCataloguePath, "utf8")) as any[];
    entries[0].wrapper.command = "bin/fakecmd";
    const p = join(mkdtempSync(join(tmpdir(), "cat-")), "c.yaml");
    writeFileSync(p, stringify(entries));
    expect(() => loadCatalogue(p, known())).toThrow(/fake-token/);
    const run = mkdtempSync(join(tmpdir(), "run-"));
    expect(await writeShims(run, [], { configPath: "x", binDir })).toBeNull();
    expect(existsSync(join(run, "bin"))).toBe(false);
  });
  it("gives every stage the Cargo settings that keep a worktree's build output small, unless the scheduler's environment sets them", async () => {
    const { cargoEnv } = await import("../src/runner/credentials.ts");
    const saved = { inc: process.env.CARGO_INCREMENTAL, debug: process.env.CARGO_PROFILE_DEV_DEBUG };
    delete process.env.CARGO_INCREMENTAL; delete process.env.CARGO_PROFILE_DEV_DEBUG;
    try {
      expect(stageEnv("/b", "/s")).toMatchObject({ CARGO_INCREMENTAL: "0", CARGO_PROFILE_DEV_DEBUG: "line-tables-only" });
      expect(stageEnv("/b", "/s")).not.toHaveProperty("CARGO_TARGET_DIR");
      expect(stageEnv("/b", "/s")).not.toHaveProperty("CARGO_BUILD_BUILD_DIR");
      expect(cargoEnv({ CARGO_INCREMENTAL: "1" })).toEqual({ CARGO_PROFILE_DEV_DEBUG: "line-tables-only" });
    } finally {
      if (saved.inc !== undefined) process.env.CARGO_INCREMENTAL = saved.inc;
      if (saved.debug !== undefined) process.env.CARGO_PROFILE_DEV_DEBUG = saved.debug;
    }
  });
  it("puts the shim directory first on PATH only when there is one", () => {
    expect(stageEnv("/b", "/s", undefined, undefined, "/r/bin").PATH.startsWith("/r/bin:/b:")).toBe(true);
    expect(stageEnv("/b", "/s").PATH.startsWith("/b:")).toBe(true);
  });
  it("gives the wrapped child the secret and nobody else; writes nothing and leaks nothing", async () => {
    const t = await shimEnv();
    const r = spawnSync("fakecmd", ["--env"], { env: t.env, encoding: "utf8" });
    expect(r.stdout.trim()).toBe("FAKE_SECRET=set");
    expect(r.status).toBe(0);
    const echoed = spawnSync("fakecmd", ["--echo-secret"], { env: t.env, encoding: "utf8" });
    expect(echoed.stdout.trim()).toBe("S3CRET-fake-value");
    const own = spawnSync("sh", ["-c", 'echo "${FAKE_SECRET-unset}"'], { env: t.env, encoding: "utf8" });
    expect(own.stdout.trim()).toBe("unset");
    const exit = spawnSync("fakecmd", ["x", "y"], { env: { ...t.env, FAKECMD_EXIT: "3" }, encoding: "utf8" });
    expect(exit.status).toBe(3);
    expect(exit.stdout.trim()).toBe("args: x y");
    expect(readdirSync(t.state)).toEqual([]);
    for (const f of walk(t.runDir)) expect(readFileSync(f, "utf8")).not.toContain("S3CRET-fake-value");
  });
  it("fails without the secret in its text when the secret is missing", async () => {
    const t = await shimEnv();
    const r = spawnSync("fakecmd", ["--env"], { env: { ...t.env, FAKE_SYSTEMD_CREDS_FAIL: "1" }, encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("cred-exec");
    expect(r.stderr).not.toContain("S3CRET");
  });
});


{

const helpers = join(import.meta.dirname, "helpers");
const fixture = join(import.meta.dirname, "fixtures", "test-catalogue.yaml");
const binDir = join(import.meta.dirname, "..", "bin");
const fake = join(helpers, "fake-systemd-creds");
const SECRET = "S3CRET-renew-value";

async function setup(entryPatch: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), "cc-"));
  const paths = statePaths(join(root, "state"));
  await ensureStateDirs(paths);
  const store = new CredentialStore({ dir: join(root, "store"), systemdCreds: fake });
  await store.writeSecret("fake-token", SECRET, "maintainer");
  const config = join(root, "scheduler.yaml");
  writeFileSync(config, readFileSync(defaultConfigPath, "utf8") + `\ncredentials:\n  dir: ${join(root, "store")}\n`);
  const catalogue = loadCatalogue(fixture, { profiles: ["backend"], agents: [] });
  const entry = { ...catalogue["fake-token"]!, ...entryPatch } as (typeof catalogue)[string];
  const failures: string[] = [];
  const log = new ActionLog(paths.actionsLog, paths);
  const parameters = new ParameterStore(paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), { slots: 1 } as never, {}));
  const noShim = { store, app: { id: 1, installation_id: 1, private_key_path: "", bot_login: "" }, now: () => new Date("2026-11-20T10:00:00Z") };
  const probe = { ...noShim, shim: { configPath: config, binDir, cataloguePath: fixture } };
  process.env.PANELATOR_SYSTEMD_CREDS = fake;
  process.env.PATH = `${helpers}:${process.env.PATH!.split(":").filter((p) => p !== helpers).join(":")}`;
  const ctx: ActionContext = {
    paths, parameters, log, levels: loadActionLevels(join(agentsDir, "actions.yaml")), now: () => new Date("2026-11-20T10:00:00Z"),
    gh: { rerunWorkflowRun: async () => {}, cancelWorkflowRun: async () => {} },
    credentials: { store, catalogue: { "fake-token": entry }, probe, configPaths: { "github-app-key": "", "telegram-bot": "" }, shim: { configPath: config, binDir, cataloguePath: fixture, runDir: join(root, "run") }, onRenewFailure: (n, r) => failures.push(`${n}: ${r}`) },
  };
  const renew = (args: Record<string, unknown> = { name: "fake-token" }) => applyAction(ctx, { agent: "credential-check", run_id: "r", kind: "renew_credential", args, why: "expiring within seven days, renew it" }, ["renew_credential"]);
  return { root, paths, store, ctx, entry, failures, renew, probe, noShim };
}

describe("renew_credential (spec 099 AC-13)", () => {
  it("renews through the shim, records the expiry from the probe, and has no undo", async () => {
    const t = await setup();
    process.env.FAKECMD_EXPIRES = "2031-02-03T04:05:06Z";
    const row = await t.renew();
    delete process.env.FAKECMD_EXPIRES;
    expect(row.status).toBe("applied");
    expect((await t.store.readIndex())["fake-token"]!.expires_at).toBe("2031-02-03T04:05:06.000Z");
    expect(row.undo).toBeNull();
    expect(row.reason).toBe("a rotated secret cannot be un-rotated");
    const undone = await undoAction(t.ctx, row.id, "maintainer");
    expect(undone).toMatchObject({ status: "refused", reason: "action is not undoable: a rotated secret cannot be un-rotated" });
    expect(t.failures).toEqual([]);
  });
  it("fails with the reason for a manual entry, a failing command and an unknown name", async () => {
    const manual = await setup({ renew: "manual" });
    expect(await manual.renew()).toMatchObject({ status: "failed", reason: expect.stringContaining("by hand") });
    expect(manual.failures).toHaveLength(1);
    const bad = await setup();
    process.env.FAKECMD_RENEW_FAIL = "1";
    const row = await bad.renew();
    delete process.env.FAKECMD_RENEW_FAIL;
    expect(row).toMatchObject({ status: "failed", reason: expect.stringContaining("renew command failed") });
    expect(await bad.renew({ name: "nope" })).toMatchObject({ status: "refused" });
    expect(await bad.renew({ name: "fake-token", extra: 1 })).toMatchObject({ status: "refused" });
  });
});

describe("renew_credential reports its status (spec 569)", () => {
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const withEnv = async <T,>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> => {
    const old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    try { return await fn(); } finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
  };
  const renewing = (t: Awaited<ReturnType<typeof setup>>, entry: Record<string, unknown>) => { t.ctx.credentials!.catalogue = { "fake-token": { ...t.entry, ...entry } as typeof t.entry }; };
  const hung = async (t: Awaited<ReturnType<typeof setup>>, fn: () => Promise<void>) => {
    const pidFile = join(t.root, "pid");
    process.env.FAKECMD_PIDFILE = pidFile;
    try { await fn(); const pid = Number(readFileSync(pidFile, "utf8")); await expect.poll(() => alive(pid), { timeout: 3_000 }).toBe(false); }
    finally {
      delete process.env.FAKECMD_PIDFILE;
      if (existsSync(pidFile)) { const pid = Number(readFileSync(pidFile, "utf8")); if (pid && alive(pid)) process.kill(pid, "SIGKILL"); }
      await rm(t.root, { recursive: true, force: true });
    }
  };
  const expiry = async (t: Awaited<ReturnType<typeof setup>>) => (await t.store.readIndex())["fake-token"]?.expires_at ?? null;

  it("success: applied, no failure", async () => {
    const t = await setup();
    const row = await t.renew();
    expect(row).toMatchObject({ status: "applied", reason: "a rotated secret cannot be un-rotated" });
    expect(t.failures).toEqual([]);
  });
  it("failure: the last output line with the exit code", async () => {
    const t = await setup();
    const row = await withEnv({ FAKECMD_RENEW_FAIL: "1" }, () => t.renew());
    expect(row).toMatchObject({ status: "failed", reason: "renew command failed (exit 1): renew failed" });
    expect(t.failures).toEqual(["fake-token: renew command failed (exit 1): renew failed"]);
  });
  it("a leaked secret is redacted", async () => {
    const t = await setup();
    renewing(t, { renew: { command: "fakecmd --leak" } });
    const row = await t.renew();
    expect(row).toMatchObject({ status: "failed", reason: "renew command failed (exit 2): <secret>" });
    expect(JSON.stringify([row, t.failures])).not.toContain("S3CRET");
    expect(t.failures).toEqual(["fake-token: renew command failed (exit 2): <secret>"]);
  });
  it("a long line is cut at 200 characters", async () => {
    const t = await setup();
    renewing(t, { renew: { command: `fakecmd ${"x".repeat(300)}` } });
    const row = await withEnv({ FAKECMD_EXIT: "3" }, () => t.renew());
    const reason = `renew command failed (exit 3): args: ${"x".repeat(194)}`;
    expect(row).toMatchObject({ status: "failed", reason });
    expect(t.failures).toEqual([`fake-token: ${reason}`]);
  });
  it("a spawn failure names the spawn error", async () => {
    const t = await setup();
    renewing(t, { renew: { command: "nosuchcmd-569 --renew" } });
    const row = await t.renew();
    expect(row).toMatchObject({ status: "failed", reason: "renew command failed: spawn nosuchcmd-569 ENOENT" });
    expect(t.failures).toEqual(["fake-token: renew command failed: spawn nosuchcmd-569 ENOENT"]);
  });
  it("a missing secret fails before anything is spawned", async () => {
    const t = await setup();
    renewing(t, { renew: { command: "fakecmd --hang" } });
    t.ctx.credentials!.timeoutsMs = { renew: 2_000 };
    const pidFile = join(t.root, "pid");
    await rm(join(t.root, "store", "fake-token.cred"));
    try {
      const row = await withEnv({ FAKECMD_PIDFILE: pidFile }, () => t.renew());
      expect(row.status).toBe("failed");
      expect(row.reason).toMatch(/^cannot read credential fake-token:/);
      expect(t.failures).toEqual([`fake-token: ${row.reason}`]);
      expect(existsSync(pidFile)).toBe(false);
    } finally { await rm(t.root, { recursive: true, force: true }); }
  }, 25_000);
  it("a renew timeout is named, redacted and leaves no process", async () => {
    const t = await setup();
    renewing(t, { renew: { command: "fakecmd --hang" } });
    t.ctx.credentials!.timeoutsMs = { renew: 2_000 };
    const before = await expiry(t);
    await hung(t, async () => {
      const row = await t.renew();
      expect(row).toMatchObject({ status: "failed", reason: "renew command timed out after 2 s: hanging <secret>" });
      expect(t.failures).toEqual(["fake-token: renew command timed out after 2 s: hanging <secret>"]);
      expect(await expiry(t)).toBe(before);
    });
  }, 25_000);
  it("a probe timeout leaves the expiry and the applied row", async () => {
    const t = await setup();
    renewing(t, { expiry: { probe: "fakecmd --hang" } });
    t.ctx.credentials!.timeoutsMs = { probe: 2_000 };
    const before = await expiry(t);
    await hung(t, async () => {
      const row = await t.renew();
      expect(row).toMatchObject({ status: "applied", reason: "a rotated secret cannot be un-rotated" });
      expect(await expiry(t)).toBe(before);
      expect(t.failures).toEqual([]);
    });
  }, 25_000);
});

describe("renew_credential after a check (spec 185 AC-5)", () => {
  it("does not record the expiry after a failed or skipped check, and notifies once", async () => {
    const f = await setup();
    const before = (await f.store.readIndex())["fake-token"]?.expires_at ?? null;
    process.env.FAKECMD_CHECK_FAIL = "1";
    const row = await f.renew();
    delete process.env.FAKECMD_CHECK_FAIL;
    expect(row).toMatchObject({ status: "failed", reason: expect.stringContaining("check failed after renewal: check command failed (exit 1)") });
    expect((await f.store.readIndex())["fake-token"]!.expires_at ?? null).toBe(before);
    expect(f.failures).toHaveLength(1);
    const s = await setup();
    s.ctx.credentials!.probe = s.noShim;
    const row2 = await s.renew();
    expect(row2).toMatchObject({ status: "failed", reason: expect.stringContaining("check skipped after renewal: no shim options") });
    expect((await s.store.readIndex())["fake-token"]!.expires_at ?? null).toBe(before);
    expect(s.failures).toHaveLength(1);
  });
});

describe("command check (spec 185 AC-1 to AC-3)", () => {
  const leftovers = () => readdirSync(tmpdir()).filter((n) => n.startsWith("panelator-check-")).sort();
  const last = async (t: Awaited<ReturnType<typeof setup>>) => (await t.store.readIndex())["fake-token"]!.last_check;
  const withEnv = async <T,>(env: Record<string, string>, f: () => Promise<T>) => {
    Object.assign(process.env, env);
    try { return await f(); } finally { for (const k of Object.keys(env)) delete process.env[k]; }
  };
  it("is ok on exit 0 and failed with the last line on exit 1, leaving no directory", async () => {
    const before = leftovers();
    const t = await setup();
    expect(await runCheck(t.entry, t.probe)).toEqual({ status: "ok" });
    expect(await last(t)).toBe("ok");
    const r = await withEnv({ FAKECMD_CHECK_FAIL: "1" }, () => runCheck(t.entry, t.probe));
    expect(r).toEqual({ status: "failed", reason: "check command failed (exit 1): check failed" });
    expect(await last(t)).toBe("failed: check command failed (exit 1): check failed");
    expect(await runCheck({ ...t.entry, check: "othercmd --check" }, t.probe)).toEqual({ status: "failed", reason: "check does not run fakecmd" });
    expect(leftovers()).toEqual(before);
  });
  const leak = async (secret: string, check: string) => {
    const t = await setup();
    await t.store.writeSecret("fake-token", secret, "maintainer");
    const r = await withEnv({ FAKECMD_EXIT: "2" }, () => runCheck({ ...t.entry, check: check.replace("SECRET", secret) }, t.probe));
    const last_check = await last(t);
    expect(JSON.stringify(r) + last_check).not.toContain(secret.trim().split("\n")[0]!.slice(0, 20));
    return { r, last_check };
  };
  it("redacts the secret before the tail and the cut", async () => {
    expect((await leak("S3CRET-short", "fakecmd SECRET")).r).toEqual({ status: "failed", reason: "check command failed (exit 2): args: <secret>" });
    const long = "L".repeat(600);
    expect((await leak(long, "fakecmd SECRET")).r).toEqual({ status: "failed", reason: "check command failed (exit 2): args: <secret>" });
    const x = "x".repeat(190);
    const cut = await leak("S3CRET-short", `fakecmd ${x} SECRET`);
    expect(cut.r).toEqual({ status: "failed", reason: `check command failed (exit 2): args: ${x} <se` });
    expect(cut.last_check).toBe(`failed: check command failed (exit 2): args: ${x} <se`);
  });
  it("redacts a secret of two lines whole before the last line is picked", async () => {
    const t = await setup();
    await t.store.writeSecret("fake-token", "first-line-secret\nsecond-line-secret", "maintainer");
    const r = await runCheck({ ...t.entry, check: "fakecmd --leak" }, t.probe);
    expect(r).toEqual({ status: "failed", reason: "check command failed (exit 2): <secret>" });
  });
  it("fails with the store's reason when the secret is missing, and skips without shim options", async () => {
    const t = await setup();
    await rm(join(t.root, "store", "fake-token.cred"), { force: true });
    const r = await runCheck(t.entry, t.probe);
    expect(r.status).toBe("failed");
    const u = await setup();
    expect(await runCheck(u.entry, u.noShim)).toEqual({ status: "skipped", reason: "no shim options: command checks run only where the scheduler wires them" });
    expect(await last(u)).toBeNull();
  });
});

describe("the shim's result (spec 569 AC-3)", () => {
  it("says timedOut: false for a run that exits by itself", async () => {
    const t = await setup();
    try {
      const run = await runThroughShim(t.entry, ["fakecmd", "--renew"], { ...t.probe.shim!, runDir: join(t.root, "run"), redact: (s) => s.replaceAll(SECRET, "<secret>") });
      expect(run).toEqual({ code: 0, output: "renewed", timedOut: false });
    } finally { await rm(t.root, { recursive: true, force: true }); }
  });
});

describe("the shim's timeout (spec 185 AC-1 steps 3 and 4)", () => {
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  it("kills the wrapped command that hangs and settles with its redacted output", async () => {
    const t = await setup();
    const pidFile = join(t.root, "pid");
    const runDir = join(t.root, "run");
    let pid = 0;
    let deadline: NodeJS.Timeout | undefined;
    process.env.FAKECMD_PIDFILE = pidFile;
    try {
      const run = runThroughShim(t.entry, ["fakecmd", "--hang"], { ...t.probe.shim!, runDir, timeoutMs: 5_000, redact: (s) => s.replaceAll(SECRET, "<secret>") });
      // The command sleeps 30 s: a result this side of 15 s did not wait for it.
      const result = await Promise.race([run, new Promise<"pending">((r) => (deadline = setTimeout(() => r("pending"), 15_000)))]);
      expect(existsSync(pidFile)).toBe(true);
      pid = Number(readFileSync(pidFile, "utf8"));
      expect(result).toEqual({ code: null, output: "hanging <secret>", timedOut: true });
      await expect.poll(() => alive(pid), { timeout: 3_000 }).toBe(false);
    } finally {
      clearTimeout(deadline);
      delete process.env.FAKECMD_PIDFILE;
      if (!pid && existsSync(pidFile)) pid = Number(readFileSync(pidFile, "utf8"));
      if (pid && alive(pid)) process.kill(pid, "SIGKILL");
      await rm(t.root, { recursive: true, force: true });
    }
  }, 25_000);
});

describe("credential check input (spec 099 AC-12)", () => {
  it("runs runCheck per entry and the scope check once, validates, and holds no secret", async () => {
    const t = await setup();
    let scopeCalls = 0;
    const input = await buildCredentialCheckInput({ paths: t.paths, catalogue: t.ctx.credentials!.catalogue, probe: t.probe, warnDays: 7, scope: async () => (scopeCalls++, { status: "failed", reason: "also o/other" }), now: new Date("2026-11-20T10:00:00Z") }, [], null);
    expect(scopeCalls).toBe(1);
    expect(Object.keys(input.checks)).toEqual(["fake-token"]);
    expect(input.scope).toEqual({ status: "failed", reason: "also o/other", found: null, asked_at: null, decision: null });
    expect(input.entries[0]).toMatchObject({ name: "fake-token", set: true, renew: "command", expiry: "probe" });
    expect(validate("credential-check-input", input)).toEqual({ ok: true });
    expect(input.checks["fake-token"]).toEqual({ status: "ok" });
    expect((await t.store.readIndex())["fake-token"]!.last_check).toBe("ok");
    expect(JSON.stringify(input)).not.toContain(SECRET);
    expect(JSON.stringify(input)).not.toContain("plain");
    expect(readdirSync(t.paths.root)).toBeDefined();
  });
  it("keeps the strict check and input failed even while the maintainer's decision holds (spec 281 AC-7, AC-8)", async () => {
    const { checkInstallationScope } = await import("../src/contacts/scope.ts");
    const { judgeScope, readScopeRecord, writeScopeRecord } = await import("../src/contacts/scope-decision.ts");
    const t = await setup();
    const now = new Date("2026-11-20T10:00:00Z");
    const found = { installations: [7], repository_selection: "selected", repositories: ["o/other", "o/r"] };
    const scope = () => checkInstallationScope({ app: { appInstallations: async () => [{ id: 7, repository_selection: "selected" }], installationRepositories: async () => ["o/r", "o/other"] }, installationId: 7, repo: "o/r" });
    const sent: string[] = [];
    const judge = (result: Awaited<ReturnType<typeof scope>>) => judgeScope(result, { paths: t.paths, repo: "o/r", telegram: null, telegramConfigured: false, notifier: { notify: async (n) => { sent.push(n.text); } }, gh: { issue: async () => { throw new Error("a date term needs no GitHub lookup"); } }, now: () => now, log: () => {} });
    const build = () => buildCredentialCheckInput({ paths: t.paths, catalogue: {}, probe: t.probe, warnDays: 7, scope, judge, now }, [], null);
    const first = await build();
    expect(first.scope).toMatchObject({ status: "failed", found, asked_at: now.toISOString(), decision: null });
    expect(sent).toHaveLength(1);
    const rec = await readScopeRecord(t.paths);
    const decision = { found, until: "2026-12-20", until_issue: null, recorded_at: now.toISOString(), by: "command" as const };
    await writeScopeRecord(t.paths, { ...rec, decision });
    expect(await scope()).toMatchObject({ status: "failed", found });
    const kept = await build();
    expect(kept.scope).toMatchObject({ status: "failed", found, asked_at: now.toISOString(), decision: { until: "2026-12-20", until_issue: null, recorded_at: now.toISOString(), by: "command" } });
    expect(kept.scope.decision).not.toHaveProperty("found");
    expect(sent).toHaveLength(1);
    expect(validate("credential-check-input", kept)).toEqual({ ok: true });
    expect(validate("credential-check-input", { ...kept, scope: { ...kept.scope, found: { repositories: [] } } }).ok).toBe(false);
    expect(validate("credential-check-input", { ...kept, scope: { ...kept.scope, decision: { until: "2026-12-20" } } }).ok).toBe(false);
  });
  it("the checked-in agent loads with its limits and the result schema accepts warnings", () => {
    const def = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")))["credential-check"]!;
    expect(def).toMatchObject({ tier: "standard", worktree: "none", profile: "none", input: "credential-check-input", output: "credential-check-result", actions: ["renew_credential"], trigger: { schedule: "1d", events: ["credential_expiry"] } });
    expect(def.credentials ?? []).toEqual([]);
    expect(readFileSync(join(agentsDir, "standing", "credential-check.md"), "utf8")).toContain("`scope.decision` holds the recorded answer");
    expect(validate("credential-check-result", { summary: "s", warnings: [{ name: "a", expires_at: null, steps: ["x"] }] })).toEqual({ ok: true });
    expect(validate("credential-check-result", { summary: "s", warnings: [{ name: "a" }] })).toMatchObject({ ok: false });
  });
});

}

describe("the aws-sso check (spec 068 AC-1, AC-2)", () => {
  const FIXHOME = join(import.meta.dirname, "fixtures", "aws-home");
  const ACCT = "123456789012";
  async function awsSetup(opts: { block?: boolean; account?: string; profile?: string; secret?: string | null; home?: string } = {}) {
    const t = await setup();
    const fx = mkdtempSync(join(tmpdir(), "fxaws-"));
    writeFileSync(join(fx, "identity.json"), JSON.stringify({ Account: opts.account ?? ACCT, Arn: "arn:x" }));
    writeFileSync(join(fx, "calls.log"), "");
    const config = { profile: "panelator-delivery", account_id: ACCT, region: "us-east-2", pull_interval_h: 24 };
    const env = { ...process.env, HOME: opts.home ?? FIXHOME, FAKE_AWS_DIR: fx };
    const mk = (profile: string) => awsCli({ profile, region: config.region }, { command: join(import.meta.dirname, "helpers", "fake-aws"), env });
    const probe: CheckContext = { ...t.probe, aws: { config: opts.block === false ? undefined : config, cli: mk, env } };
    if (opts.secret !== null) await t.store.writeSecret("aws-sso", opts.secret ?? opts.profile ?? "panelator-delivery", "maintainer");
    const calls = () => readFileSync(join(fx, "calls.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]);
    return { ...t, probe, calls, entry: t.catalogue["aws-sso"] };
  }
  it("is ok for the configured account, runs through --profile, and writes the expiry to the index", async () => {
    const t = await awsSetup();
    expect(await runCheck(t.entry, t.probe)).toEqual({ status: "ok" });
    expect(t.calls()).toEqual([["sts", "get-caller-identity", "--profile", "panelator-delivery", "--region", "us-east-2", "--output", "json"]]);
    const i = (await t.store.readIndex())["aws-sso"];
    expect([i.last_check, i.expires_at, i.renewable]).toEqual(["ok", "2099-01-01T00:00:00.000Z", true]);
    expect(JSON.stringify(i)).not.toContain("SSOSECRET");
  });
  it("fails for another account but still records the expiry", async () => {
    const t = await awsSetup({ account: "999999999999" });
    const r = await runCheck(t.entry, t.probe);
    expect(r).toMatchObject({ status: "failed", reason: expect.stringContaining("999999999999") });
    expect((await t.store.readIndex())["aws-sso"].expires_at).toBe("2099-01-01T00:00:00.000Z");
  });
  it("is skipped without an aws block, reads nothing and leaves last_check null", async () => {
    const t = await awsSetup({ block: false });
    expect(await runCheck(t.entry, t.probe)).toEqual({ status: "skipped", reason: "aws: off: no aws block in agents/scheduler.yaml" });
    expect(t.calls()).toEqual([]);
    expect((await t.store.readIndex())["aws-sso"].last_check).toBeNull();
  });
  it("fails naming cred set when the credential is not set, and for a secret that is not a profile name", async () => {
    const t = await awsSetup({ secret: null });
    const r = await runCheck(t.entry, t.probe);
    expect(r).toMatchObject({ status: "failed", reason: expect.stringContaining("cred set aws-sso") });
    const u = await awsSetup({ secret: "bad name; rm" });
    expect(await runCheck(u.entry, u.probe)).toEqual({ status: "failed", reason: "not a profile name" });
    expect(u.calls()).toEqual([]);
  });
  it("sets expires_at to null for a non-SSO profile and leaves the index alone on an error", async () => {
    const t = await awsSetup({ profile: "plain" });
    await t.store.writeExpiry("aws-sso", "2030-01-01T00:00:00.000Z");
    expect((await runCheck(t.entry, t.probe)).status).toBe("ok");
    expect((await t.store.readIndex())["aws-sso"].expires_at).toBeNull();
    const u = await awsSetup({ profile: "nope" });
    await u.store.writeExpiry("aws-sso", "2030-01-01T00:00:00.000Z");
    expect((await runCheck(u.entry, u.probe)).status).toBe("ok");
    expect((await u.store.readIndex())["aws-sso"].expires_at).toBe("2030-01-01T00:00:00.000Z");
  });
  it("writes renewable with the expiry, and the index validates with renewable and heads_up_for (spec 068 AC-2)", async () => {
    const t = await awsSetup({ profile: "plain" });
    await t.store.writeExpiry("aws-sso", "2030-01-01T00:00:00.000Z", true);
    await t.store.writeHeadsUp("aws-sso", "2030-01-01T00:00:00.000Z");
    await t.store.writeHeadsUp("nobody", "x");
    const i = await t.store.readIndex();
    expect(i["aws-sso"]).toMatchObject({ renewable: true, heads_up_for: "2030-01-01T00:00:00.000Z" });
    expect(i.nobody).toBeUndefined();
    expect(validate("credential-index", i).ok).toBe(true);
    await t.store.writeExpiry("aws-sso", "2031-01-01T00:00:00.000Z");
    expect((await t.store.readIndex())["aws-sso"].renewable).toBe(true);
    expect((await runCheck(t.entry, t.probe)).status).toBe("ok"); // a plain profile: none clears renewable
    expect((await t.store.readIndex())["aws-sso"]).not.toHaveProperty("renewable");
  });
  it("a renewable session whose access token is lapsing or lapsed records the registration's time and produces no credential_expiry (spec 068 AC-2, issue #456)", async () => {
    const home = mkdtempSync(join(tmpdir(), "aws-renew-"));
    mkdirSync(join(home, ".aws", "sso", "cache"), { recursive: true });
    writeFileSync(join(home, ".aws", "config"), "[sso-session default]\nsso_start_url = https://example.awsapps.com/start\nsso_region = us-east-2\n\n[profile panelator-delivery]\nsso_session = default\nsso_account_id = 123456789012\nsso_role_name = PanelatorDelivery\n");
    const cache = join(home, ".aws", "sso", "cache", "7505d64a54e061b7acd54ccd58b49dc43500b635.json"); // sha1("default")
    const reg = new Date(Date.now() + 60 * 86400000).toISOString();
    for (const offset of [-3600000, 3600000]) {
      const expiresAt = new Date(Date.now() + offset).toISOString();
      writeFileSync(cache, JSON.stringify({ startUrl: "https://example.awsapps.com/start", accessToken: "SSOSECRET-ACCESS", refreshToken: "SSOSECRET-REFRESH", clientSecret: "SSOSECRET-CLIENT", expiresAt, registrationExpiresAt: reg }));
      const t = await awsSetup({ home });
      expect(await runCheck(t.entry, t.probe)).toEqual({ status: "ok" });
      const i = (await t.store.readIndex())["aws-sso"];
      expect(i).toMatchObject({ last_check: "ok", expires_at: new Date(reg).toISOString(), renewable: true });
      expect(JSON.stringify(i)).not.toContain("SSOSECRET");
      const statePath = join(mkdtempSync(join(tmpdir(), "exp-")), "state.json");
      expect(await expiryEvents({ store: t.store, catalogue: { "aws-sso": t.entry }, warnDays: 7, statePath, now: () => new Date() })).toEqual([]);
    }
  });
  it("the producer skips a renewable credential already warned for its expires_at, unless the last check failed", async () => {
    const t = await awsSetup();
    const soon = new Date(Date.now() + 3 * 86400000).toISOString();
    const run = async () => {
      const statePath = join(mkdtempSync(join(tmpdir(), "exp-")), "state.json");
      return expiryEvents({ store: t.store, catalogue: { "aws-sso": t.entry }, warnDays: 7, statePath, now: () => new Date() });
    };
    await t.store.writeExpiry("aws-sso", soon, true);
    expect(await run()).toHaveLength(1);
    await t.store.writeHeadsUp("aws-sso", soon);
    expect(await run()).toEqual([]);
    await t.store.writeCheck("aws-sso", { last_checked_at: new Date().toISOString(), last_check: "failed: no" });
    expect(await run()).toHaveLength(1);
    await t.store.writeCheck("aws-sso", { last_checked_at: new Date().toISOString(), last_check: "ok" });
    await t.store.writeExpiry("aws-sso", new Date(Date.parse(soon) + 86400000).toISOString(), true);
    expect(await run()).toHaveLength(1); // a new expires_at is warned for again
    await t.store.writeExpiry("aws-sso", soon, false);
    await t.store.writeHeadsUp("aws-sso", soon);
    expect(await run()).toHaveLength(1); // not renewable: daily as before
  });
});

describe("the console-github-oauth credential (spec 129 AC-9)", () => {
  const console_ = { url: "https://c.example", github_client_id: "cid" };
  const answer = (status: number, clientId = "cid") => {
    const seen: string[] = [];
    const f = (async (url: string) => {
      seen.push(url);
      return new Response(null, { status, headers: status === 302 ? { location: `https://github.com/login/oauth/authorize?client_id=${clientId}` } : {} });
    }) as unknown as typeof fetch;
    return { seen, fetch: f };
  };
  const check = async (t: Awaited<ReturnType<typeof setup>>, patch: Partial<CheckContext>) => {
    const result = await runCheck(t.catalogue["console-github-oauth"]!, { ...t.probe, ...patch });
    return { result, index: (await t.store.readIndex())["console-github-oauth"] };
  };

  it("is in the repository catalogue with its builtin and three steps", () => {
    const e = repoCatalogue()["console-github-oauth"]!;
    expect(e).toMatchObject({ provider: "github", used_by: ["scheduler"], wrapper: "none", expiry: "none", check: { builtin: "console-sign-in" }, renew: "manual" });
    expect(e.purpose).toBe("The GitHub OAuth app the maintainer console signs in with (spec 051 AC-5); its client secret is an SSM parameter of the delivery account, never in the store.");
    expect(e.access).toEqual(["an OAuth app owned by the maintainer's account; sign-in requests the `read:user` scope and reads only the login"]);
    expect(e.setup).toHaveLength(3);
    expect(e.setup[0]).toContain("<url>/auth/callback");
    expect(e.setup[1]).toContain("aws ssm put-parameter --name /panelator/console/github_client_secret");
  });
  it("is skipped without a console block or a client id, making no request", async () => {
    const t = await setup();
    const net = answer(302);
    for (const c of [undefined, { ...console_, github_client_id: "" }]) {
      expect(await check(t, { console: c, fetch: net.fetch })).toEqual({ result: { status: "skipped", reason: "console sign-in is not configured" }, index: undefined });
    }
    expect(net.seen).toEqual([]);
  });
  it("is ok on the redirect with the configured client id, and recorded as held with no blob", async () => {
    const t = await setup();
    const net = answer(302);
    const { result, index } = await check(t, { console: console_, fetch: net.fetch });
    expect(result).toEqual({ status: "ok" });
    expect(net.seen).toEqual(["https://c.example/auth/login"]);
    expect(index).toMatchObject({ name: "console-github-oauth", last_check: "ok" });
    expect(existsSync(join(t.store.dir, "console-github-oauth.cred"))).toBe(false);
  });
  it("is failed with the status otherwise", async () => {
    const t = await setup();
    const down = await check(t, { console: console_, fetch: answer(503).fetch });
    expect(down.result).toEqual({ status: "failed", reason: "503, expected a 302 to GitHub" });
    expect(down.index).toBeUndefined();
    expect((await check(t, { console: console_, fetch: answer(302, "other").fetch })).result).toEqual({ status: "failed", reason: "302, the redirect carries another client id" });
  });
  it("refuses `cred set`, reading nothing and storing nothing", async () => {
    const t = await setup();
    let read = false;
    const out = await credCommand("set", "console-github-oauth", { ctx: t.ctx, readStdin: async () => { read = true; return "x"; } });
    expect(out.exitCode).toBe(1);
    expect(out.lines.join("\n")).toContain("the client secret is an SSM parameter of the delivery account; see the entry's setup");
    expect(read).toBe(false);
    expect((await t.store.readIndex())["console-github-oauth"]).toBeUndefined();
    expect(existsSync(join(t.store.dir, "console-github-oauth.cred"))).toBe(false);
  });
});

describe("the aws_scale policy in tools/README.md (spec 143 AC-3)", () => {
  it("scopes Lambda and DynamoDB by name and CloudFront to the delivery account's distributions", () => {
    const readme = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "tools", "README.md");
    const text = readFileSync(readme, "utf8");
    const start = text.indexOf("The four policy actions `aws_scale` needs");
    expect(start).toBeGreaterThanOrEqual(0);
    const fence = text.indexOf("```json", start);
    expect(fence).toBeGreaterThan(start);
    const bodyStart = text.indexOf("\n", fence) + 1;
    const bodyEnd = text.indexOf("```", bodyStart);
    const policy = JSON.parse(text.slice(bodyStart, bodyEnd)) as {
      Statement: { Action: string[]; Resource: string[] }[];
    };
    expect(policy.Statement).toHaveLength(1);
    expect(policy.Statement[0]!.Action).toEqual([
      "lambda:PutFunctionConcurrency",
      "cloudfront:GetDistributionConfig",
      "cloudfront:UpdateDistribution",
      "dynamodb:UpdateTable",
    ]);
    expect(policy.Statement[0]!.Resource).toEqual([
      "arn:aws:lambda:*:*:function:panelator-*",
      "arn:aws:cloudfront::*:distribution/*",
      "arn:aws:dynamodb:*:*:table/panelator-*",
    ]);
    const between = text.slice(start, fence).replace(/\s+/g, " ");
    expect(between).toContain("the CloudFront actions on the delivery account's distributions");
  });
});
