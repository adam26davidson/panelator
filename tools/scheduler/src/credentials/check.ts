import { execFile } from "node:child_process";
import { createPrivateKey } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AwsConfig, Config, ConsoleConfig } from "../config.ts";
import type { AwsCli } from "../aws/cli.ts";
import { ssoExpiry } from "../aws/sso.ts";
import { checkSignIn } from "../console/check.ts";
import { createAppClient } from "../github/auth.ts";
import { TelegramClient, TelegramApiError } from "../telegram/client.ts";
import { BUILTINS, type CredentialEntry } from "./catalogue.ts";
import { runThroughShim } from "./shims.ts";
import type { CredentialStore } from "./store.ts";

export { BUILTINS };
export type CheckResult = { status: "ok" } | { status: "failed"; reason: string } | { status: "skipped"; reason: string };
export interface CheckContext {
  store: CredentialStore;
  app: Config["app"];
  fetch?: typeof fetch;
  telegramBaseUrl?: string;
  now: () => Date;
  /** Spec 068 AC-1: what a `provider: aws` entry's check needs; absent `config` means AWS is off. */
  aws?: { config?: AwsConfig; cli: (profile: string) => AwsCli; env: NodeJS.ProcessEnv };
  /** Spec 118 AC-6: what `claude auth status --json` prints; rejects when the command fails. The real command when unset. */
  claudeAuthStatus?: () => Promise<string>;
  /** Spec 129 AC-9: the `console` block; absent means the console is off. */
  console?: Pick<ConsoleConfig, "url" | "github_client_id">;
  /** Spec 185 AC-4: what a command check needs to run through its entry's shim; absent, command checks are skipped. */
  shim?: { configPath: string; binDir: string; cataloguePath?: string };
}

export const CLAUDE_LOGIN = "claude-login";
export const CONSOLE_OAUTH = "console-github-oauth";
const CLAUDE_STATUS_TIMEOUT_MS = 30_000;

const failed = (reason: string): CheckResult => ({ status: "failed", reason });

/** Spec 069 AC-2: sign an App JWT with the stored key and call `GET /app`; nothing else is read or written. */
async function githubApp(ctx: CheckContext): Promise<CheckResult> {
  const key = await ctx.store.readSecret("github-app-key");
  try {
    createPrivateKey(key);
  } catch {
    return failed("key does not parse");
  }
  try {
    const me = await createAppClient(ctx.app, key, ctx.fetch ?? fetch, { retry: false }).appIdentity();
    if (me.id === ctx.app.id) return { status: "ok" };
    return failed(`key belongs to App ${me.id}, configured App is ${ctx.app.id}`);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 401) return failed("GitHub refused the JWT (401)");
    return failed(String(status ?? (e as Error).message));
  }
}

/** Spec 069 AC-4: `getMe` with the stored bot token. Spec 160 AC-1: only a Bot API 401 is `unauthorized`. */
async function telegramGetMe(ctx: CheckContext): Promise<CheckResult> {
  const raw = await ctx.store.readSecret("telegram-bot");
  let parsed: { bot_token?: unknown; chat_id?: unknown };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return failed("secret is not { bot_token, chat_id }");
  }
  if (!parsed || typeof parsed.bot_token !== "string" || !parsed.bot_token || (typeof parsed.chat_id !== "number" && typeof parsed.chat_id !== "string")) return failed("secret is not { bot_token, chat_id }");
  const token = parsed.bot_token;
  try {
    await new TelegramClient(token, Number(parsed.chat_id), ctx.telegramBaseUrl).getMe();
    return { status: "ok" };
  } catch (e) {
    if (e instanceof TelegramApiError) {
      if (!e.bot_api && e.error_code) return failed(`connection failed (HTTP ${e.error_code}, not a Bot API response)`);
      return failed(e.bot_api && e.error_code === 401 ? "unauthorized" : String(e.error_code || e.description));
    }
    return failed((e as Error).message.split(token).join("<token>"));
  }
}

/** The object in `text`, or null when it is no JSON object. */
function jsonObject(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Spec 118 AC-6: without a shell, fixed arguments. Its output holds the account's details, so no error carries it. */
function runClaudeAuthStatus(): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("claude", ["auth", "status", "--json"], { timeout: CLAUDE_STATUS_TIMEOUT_MS, killSignal: "SIGKILL" }, (error, stdout) => {
      // Logged out, the command exits 1 and still prints its object: that is an answer, not a failure.
      if (!error || (error.code === 1 && jsonObject(stdout)?.loggedIn === false)) resolve(stdout);
      else reject(new Error("claude auth status failed"));
    });
    child.stdin?.end();
  });
}

/** Spec 118 AC-6: the two fields read from the status, and no other; null when the status could not be read. */
async function claudeLogin(ctx: Pick<CheckContext, "claudeAuthStatus">): Promise<{ loggedIn: boolean; expiresAt: string | null } | null> {
  let status: Record<string, unknown> | null;
  try {
    status = jsonObject(await (ctx.claudeAuthStatus ?? runClaudeAuthStatus)());
  } catch {
    return null;
  }
  if (!status) return null;
  const at = typeof status.loginExpiresAt === "string" ? Date.parse(status.loginExpiresAt) : NaN;
  return { loggedIn: status.loggedIn === true, expiresAt: Number.isNaN(at) ? null : new Date(at).toISOString() };
}

function loginResult(login: Awaited<ReturnType<typeof claudeLogin>>, now: Date): CheckResult {
  if (!login) return failed("auth status unreadable");
  if (!login.loggedIn) return failed("not logged in");
  if (login.expiresAt && Date.parse(login.expiresAt) <= now.getTime()) return failed(`login ended ${login.expiresAt}`);
  return { status: "ok" };
}

/** Spec 118 AC-6: the harness's own login. The store holds no secret for it, so this writes its index entry and expiry. */
async function claudeAuth(ctx: CheckContext): Promise<CheckResult> {
  const login = await claudeLogin(ctx);
  if (login) {
    if (login.loggedIn) await ctx.store.recordHeld(CLAUDE_LOGIN);
    await ctx.store.writeExpiry(CLAUDE_LOGIN, login.expiresAt, false);
  }
  return loginResult(login, ctx.now());
}

/** Spec 118 AC-6: `claude login-expiry`; writes nothing. */
export async function claudeLoginExpiry(ctx: Pick<CheckContext, "claudeAuthStatus" | "now">): Promise<{ expires_at: string } | { error: string }> {
  const login = await claudeLogin(ctx);
  const result = loginResult(login, ctx.now());
  if (result.status !== "ok") return { error: result.reason };
  return login?.expiresAt ? { expires_at: login.expiresAt } : { error: "login has no expiry" };
}

/** Spec 129 AC-9: the sign-in redirect carries the configured client id. The store holds no secret for it. */
async function consoleSignIn(ctx: CheckContext): Promise<CheckResult> {
  if (!ctx.console?.github_client_id) return { status: "skipped", reason: "console sign-in is not configured" };
  const r = await checkSignIn({ url: ctx.console.url, clientId: ctx.console.github_client_id, fetch: ctx.fetch ?? fetch });
  if (!r.ok) return failed(r.detail);
  await ctx.store.recordHeld(CONSOLE_OAUTH);
  return { status: "ok" };
}

const PROBES: Record<(typeof BUILTINS)[number], (ctx: CheckContext) => Promise<CheckResult>> = { "github-app": githubApp, "telegram-get-me": telegramGetMe, "claude-auth-status": claudeAuth, "console-sign-in": consoleSignIn };

/** Spec 068 AC-1: the `aws-sso` check, through src/aws/cli.ts with the stored profile; then the expiry from the CLI's cache. */
async function awsProvider(entry: CredentialEntry, ctx: CheckContext): Promise<CheckResult> {
  const aws = ctx.aws;
  if (!aws?.config) return { status: "skipped", reason: "aws: off: no aws block in agents/scheduler.yaml" };
  let profile: string;
  try {
    profile = (await ctx.store.readSecret(entry.name)).trim();
  } catch (e) {
    return failed((e as Error).message);
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(profile)) return failed("not a profile name");
  let result: CheckResult;
  try {
    const id = (await aws.cli(profile).run(["sts", "get-caller-identity"])) as { Account?: string };
    result = id.Account === aws.config.account_id ? { status: "ok" } : failed(`profile ${profile} is in account ${id.Account ?? "unknown"}, not ${aws.config.account_id}`);
  } catch (e) {
    result = failed((e as Error).message.split("\n")[0]);
  }
  const expiry = ssoExpiry(profile, aws.env);
  if ("expires_at" in expiry) await ctx.store.writeExpiry(entry.name, new Date(expiry.expires_at).toISOString(), expiry.renewable);
  else if ("none" in expiry) await ctx.store.writeExpiry(entry.name, null, false);
  return result;
}

/** Spec 185 AC-1: a command check runs through the entry's shim; exit 0 is ok. The reason never carries the secret. */
async function commandCheck(entry: CredentialEntry, check: string, ctx: CheckContext): Promise<CheckResult> {
  if (!ctx.shim) return { status: "skipped", reason: "no shim options: command checks run only where the scheduler wires them" };
  let secret: string;
  try {
    secret = (await ctx.store.readSecret(entry.name)).trim();
  } catch (e) {
    return failed((e as Error).message);
  }
  const wrapper = entry.wrapper;
  const words = check.trim().split(/\s+/);
  if (typeof wrapper !== "object" || words[0] !== wrapper.command) return failed(`check does not run ${typeof wrapper === "object" ? wrapper.command : "a wrapper"}`);
  const redact = (text: string) => (secret ? text.split(secret).join("<secret>") : text);
  const runDir = await mkdtemp(join(tmpdir(), "panelator-check-"));
  try {
    const run = await runThroughShim(entry, words, { ...ctx.shim, runDir, timeoutMs: 60_000, redact });
    if (run.code === 0) return { status: "ok" };
    const line = (run.output.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "").slice(0, 200);
    return failed(`check command failed${run.code === null ? "" : ` (exit ${run.code})`}${line ? `: ${line}` : ""}`);
  } finally {
    await rm(runDir, { recursive: true, force: true });
  }
}

/** The one function that runs an entry's check and the only writer of the index's check fields (spec 069 AC-5). */
export async function runCheck(entry: CredentialEntry, ctx: CheckContext): Promise<CheckResult> {
  let result: CheckResult;
  if (entry.provider === "aws" && typeof entry.check === "string") result = await awsProvider(entry, ctx);
  else if (typeof entry.check === "string") result = await commandCheck(entry, entry.check, ctx);
  else {
    try {
      result = await PROBES[entry.check.builtin](ctx);
    } catch (e) {
      result = failed((e as Error).message);
    }
  }
  await ctx.store.writeCheck(entry.name, {
    last_checked_at: ctx.now().toISOString(),
    last_check: result.status === "ok" ? "ok" : result.status === "failed" ? `failed: ${result.reason}` : null,
  });
  return result;
}

const DAY_MS = 86_400_000;
export interface ExpiryState { [name: string]: string; }
export async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  try { return JSON.parse(await readFile(path, "utf8")) as T; } catch { return fallback; }
}
export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path + ".tmp", JSON.stringify(data, null, 2) + "\n");
  await rename(path + ".tmp", path);
}

/** Spec 099 AC-3: `credential_expiry` payloads from the index alone (no check runs), at most one per name per day. */
export async function expiryEvents(ctx: { store: CredentialStore; catalogue: Record<string, CredentialEntry>; warnDays: number; statePath: string; now: () => Date }): Promise<{ name: string; expires_at: string | null; last_check: string | null }[]> {
  const index = await ctx.store.readIndex();
  const now = ctx.now();
  const raw = await readJsonFile<Record<string, unknown>>(ctx.statePath, {});
  const state: ExpiryState = typeof raw.emitted === "object" && raw.emitted ? (raw.emitted as ExpiryState) : (Object.fromEntries(Object.entries(raw).filter(([k, v]) => k !== "notified" && typeof v === "string")) as ExpiryState);
  const out: { name: string; expires_at: string | null; last_check: string | null }[] = [];
  for (const name of Object.keys(ctx.catalogue)) {
    const e = index[name];
    if (!e) continue;
    const expiring = e.expires_at !== null && Date.parse(e.expires_at) - now.getTime() <= ctx.warnDays * DAY_MS;
    const failing = typeof e.last_check === "string" && e.last_check.startsWith("failed");
    if (!expiring && !failing) continue;
    // Spec 068 AC-2: a renewable credential already warned for this expires_at, whose last check passed, is not asked about again.
    if (e.renewable === true && e.heads_up_for === e.expires_at && !failing) continue;
    const last = state[name] ? Date.parse(state[name]!) : NaN;
    if (!Number.isNaN(last) && now.getTime() - last < DAY_MS) continue;
    out.push({ name, expires_at: e.expires_at, last_check: e.last_check });
    state[name] = now.toISOString();
  }
  if (out.length) await writeJsonAtomic(ctx.statePath, { ...raw, emitted: state });
  return out;
}
