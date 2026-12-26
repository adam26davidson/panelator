import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AwsContext } from "../aws/context.ts";
import { readLedger, type Reservation } from "../aws/book.ts";
import type { ReserveRequest } from "../aws/ledger.ts";
import { describeScale, releaseSpend, replaceSpend, reserveSpend } from "../aws/ledger.ts";
import type { ScaleDescriptor, ScaleSetting } from "../aws/scale.ts";
import type { ConsoleConfig } from "../config.ts";
import type { ConsoleSource } from "./source.ts";

/**
 * What the console costs a month, in USD (spec 051 AC-7, figures of spec 509 AC-4); it equals the sum of the parts' `up`
 * figures below. The scheduler pushes the snapshot on every 45 s tick, about 1,920 pushes a day; the table stores it gzipped,
 * about 15 KB, so about 15 write units a push, about 0.88 million a month at 0.625 USD a million: about 0.55 USD. The held
 * change poll reads the table every 2 seconds, about 43,000 strongly consistent reads a day, about 1.3 million read units a
 * month at 0.125 USD a million: about 0.16 USD; the page's own reads add little. The parts add the API Gateway, Lambda and
 * CloudFront lines observed in December 2026 (below), and the reservation holds the ledger to the sum.
 */
export const CONSOLE_MONTHLY_USD = 2;
/** The single reservation of the earlier layout (spec 051 AC-7 as first built); a deploy replaces it with the parts (spec 140 AC-4). */
export const EARLIER_CONSOLE_WHAT = "maintainer console (CloudFront, Lambda, DynamoDB)";
/** Names fixed in console/infra/stack.yaml (a test keeps them equal). */
export const CONSOLE_FUNCTION_NAME = "panelator-console-api";
export const CONSOLE_TABLE_NAME = "panelator-console";

export interface ConsolePart {
  what: string;
  kind: ScaleDescriptor["kind"];
  /** The resource's id; null for the distribution, whose id is the stack's `DistributionId` output. */
  id: string | null;
  up: { expected_monthly_usd: number; setting: ScaleSetting };
  down: { expected_monthly_usd: number; setting: ScaleSetting };
}

/**
 * The console as three reservations, one per scalable resource (spec 140 AC-1); the `up` figures sum to CONSOLE_MONTHLY_USD.
 * Figures of spec 509 AC-4, from the December 2026 bill and the push cadence:
 * - API: the HTTP API requests (the held change poll, about 90,000 a month at 1 USD a million, and the pushes, about 58,000)
 *   and Lambda, which had no cost line in 23 days; API Gateway was 0.10 USD in 23 days, about 0.13 a month: 0.70 leaves room
 *   for logs and growth. Down (reserved concurrency 0) the function runs nothing but the scheduler's push and poll still reach
 *   the HTTP API; the poller backs off to 60 s on failure, at most about 45,000 requests a month: 0.10.
 * - Table: on demand, about 0.55 USD for the compressed pushes (about 15 write units each, 1,920 a day) and about 0.16 USD for
 *   the change poll's reads, about 0.75 USD, rounded up to 1.00. Provisioned at 1 read and 1 write unit it lists at about 0.57
 *   USD a month without the free tier: 0.60. At 1 write unit a compressed push every 45 s fits where an uncompressed one did not.
 * - Distribution: CloudFront was 0.11 USD in 23 days, about 0.15 a month: 0.30. Disabled it serves nothing and only the
 *   app's storage remains: 0.05.
 */
export const CONSOLE_PARTS: readonly ConsolePart[] = [
  { what: "maintainer console: API function (Lambda, HTTP API)", kind: "lambda-concurrency", id: CONSOLE_FUNCTION_NAME, up: { expected_monthly_usd: 0.7, setting: { reserved_concurrency: 5 } }, down: { expected_monthly_usd: 0.1, setting: { reserved_concurrency: 0 } } },
  { what: "maintainer console: table (DynamoDB)", kind: "dynamodb-throughput", id: CONSOLE_TABLE_NAME, up: { expected_monthly_usd: 1, setting: { billing_mode: "PAY_PER_REQUEST" } }, down: { expected_monthly_usd: 0.6, setting: { billing_mode: "PROVISIONED", read_capacity_units: 1, write_capacity_units: 1 } } },
  { what: "maintainer console: distribution (CloudFront, S3)", kind: "cloudfront-distribution", id: null, up: { expected_monthly_usd: 0.3, setting: { enabled: true } }, down: { expected_monthly_usd: 0.05, setting: { enabled: false } } },
];
/** The part's descriptor for resource `id`. */
export function partScale(part: ConsolePart, id: string): ScaleDescriptor {
  return { kind: part.kind, id, up: part.up, down: part.down };
}
/** The part's reservation request (spec 140 AC-3). */
function requestOf(part: ConsolePart): ReserveRequest {
  return { what: part.what, expected_monthly_usd: part.up.expected_monthly_usd, why: WHY, by: "console deploy", ...(part.id ? { scale: partScale(part, part.id) } : {}) };
}
const WHY = "The charter requires a secure, hosted, mobile-friendly interface for the maintainer; the console is that interface.";
export const STACK_NAME = "panelator-console";
export const SECRET_PARAMETER = "/panelator/console/github_client_secret";

export interface DeployOptions {
  ctx: AwsContext;
  console?: ConsoleConfig;
  /** The maintainer login and the OAuth client id (empty before the OAuth app exists). */
  maintainer: string;
  clientId: string;
  credentialsPath: string;
  templatePath: string;
  /** Builds the app and the Lambda bundle; returns the directory of the app and the zip of the function. */
  build: () => Promise<{ appDir: string; lambdaZip: string }>;
  print: (line: string) => void;
  /** Spec 324 AC-1: the commit and console tree of the checkout `build` builds from; null when they cannot be known. */
  source: () => Promise<ConsoleSource | null>;
}

const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

async function readKey(path: string): Promise<string | null> {
  if (!existsSync(path)) return null;
  const j = JSON.parse(await readFile(path, "utf8")) as { api_key?: unknown };
  return typeof j.api_key === "string" && j.api_key ? j.api_key : null;
}

async function openOf(ctx: AwsContext, what: string): Promise<Reservation | null> {
  const l = await readLedger(ctx.paths);
  return l.reservations.find((r) => r.what === what && r.released_at === null) ?? null;
}

interface Stack { status: string; outputs: Record<string, string> }

/**
 * The stack's status and outputs, or null when the stack does not exist. Any other failure (an expired SSO session, the
 * network, throttling) is thrown: it says nothing about whether the stack exists.
 */
async function describeStack(ctx: AwsContext): Promise<Stack | null> {
  try {
    const r = (await ctx.cli!.run(["cloudformation", "describe-stacks", "--stack-name", STACK_NAME])) as { Stacks?: { StackStatus?: string; Outputs?: { OutputKey: string; OutputValue: string }[] }[] };
    return { status: r.Stacks?.[0]?.StackStatus ?? "", outputs: Object.fromEntries((r.Stacks?.[0]?.Outputs ?? []).map((o) => [o.OutputKey, o.OutputValue])) };
  } catch (e) {
    if (/does not exist/i.test((e as Error).message)) return null;
    throw e;
  }
}

async function deleteStack(ctx: AwsContext): Promise<void> {
  await ctx.cli!.run(["cloudformation", "delete-stack", "--stack-name", STACK_NAME]);
  await ctx.cli!.runText(["cloudformation", "wait", "stack-delete-complete", "--stack-name", STACK_NAME], { timeoutMs: 30 * 60_000 });
}

interface StackEvent { EventId: string; Timestamp: string; ResourceType: string; LogicalResourceId: string; ResourceStatus: string; ResourceStatusReason?: string }

async function stackEvents(ctx: AwsContext): Promise<StackEvent[]> {
  const r = (await ctx.cli!.run(["cloudformation", "describe-stack-events", "--stack-name", STACK_NAME])) as { StackEvents?: StackEvent[] };
  return r.StackEvents ?? [];
}

/**
 * Spec 129 AC-3: one line for each resource that failed in this attempt, oldest first, without the cancellations that only
 * follow the first failure. `isNew` says whether an event belongs to this attempt. Empty when the events cannot be read.
 */
async function failures(ctx: AwsContext, isNew: (e: StackEvent) => boolean): Promise<string[]> {
  const events = await stackEvents(ctx).catch(() => []);
  return events
    .filter((e) => isNew(e) && e.ResourceStatus.endsWith("_FAILED") && !/^Resource (creation|update) cancelled/i.test(e.ResourceStatusReason ?? ""))
    .reverse()
    .map((e) => `${e.ResourceStatus}: ${e.ResourceType} ${e.LogicalResourceId}: ${e.ResourceStatusReason ?? "no reason given"}`);
}

/** Spec 129 AC-3: the client secret must be stored before a deploy that turns sign-in on. Names only; the value is never read. */
async function requireSecret(ctx: AwsContext): Promise<void> {
  const r = (await ctx.cli!.run(["ssm", "describe-parameters", "--parameter-filters", `Key=Name,Values=${SECRET_PARAMETER}`])) as { Parameters?: { Name?: string }[] };
  if (r.Parameters?.some((p) => p.Name === SECRET_PARAMETER)) return;
  throw new Error(`the client secret is not stored: no parameter ${SECRET_PARAMETER}. Store it with: aws ssm put-parameter --name ${SECRET_PARAMETER} --type SecureString --value <secret> --profile ${ctx.config!.profile} --region ${ctx.config!.region}`);
}

/** Deploys the stack. A failure is reported resource by resource, and a first create that failed gives back its reservation. */
async function deployStack(o: DeployOptions, overrides: string[], existed: boolean, made: string[]): Promise<void> {
  const { ctx } = o;
  // The events already there belong to earlier attempts; where they cannot be listed, the attempt's start decides.
  const earlier = existed ? await stackEvents(ctx).then((l) => new Set(l.map((e) => e.EventId))).catch(() => null) : new Set<string>();
  const started = ctx.now().getTime();
  try {
    await ctx.cli!.runText(["cloudformation", "deploy", "--stack-name", STACK_NAME, "--template-file", o.templatePath, "--capabilities", "CAPABILITY_NAMED_IAM", "--no-fail-on-empty-changeset", "--parameter-overrides", ...overrides], { timeoutMs: 30 * 60_000 });
  } catch (e) {
    const lines = await failures(ctx, (ev) => (earlier ? !earlier.has(ev.EventId) : Date.parse(ev.Timestamp) >= started));
    for (const line of lines.length ? lines : [(e as Error).message]) o.print(line);
    if (made.length) {
      // An unreadable status says nothing about what the failure left, so the reservation stays.
      const left = await describeStack(ctx).then((s) => s?.status ?? null).catch(() => "unknown");
      if (left === null || left === "ROLLBACK_COMPLETE") for (const id of made) await releaseSpend(ctx, id);
    }
    throw e;
  }
}

/** Spec 322 AC-1, AC-3: releases each reservation; one that cannot be released is printed and does not stop the rest. */
async function releaseReserved(o: DeployOptions, made: { id: string; what: string }[]): Promise<void> {
  for (const r of made) {
    try {
      await releaseSpend(o.ctx, r.id);
    } catch (e) {
      o.print(`could not release the reservation of ${r.what}: ${(e as Error).message}`);
    }
  }
}

/**
 * `console deploy`: reserve inside the cap, then deploy the stack, upload the code and the app. Throws with the reason when
 * refused. A run that stops before `cloudformation deploy` releases the parts it reserved (spec 322).
 */
export async function deployConsole(o: DeployOptions): Promise<{ url: string }> {
  const { ctx } = o;
  if (!ctx.cli) throw new Error("aws is off: no aws block in agents/scheduler.yaml");
  // Spec 510 AC-1: read first, so a deploy that cannot be recorded is refused before anything is reserved or launched.
  // Spec 324: read before the launch, so a checkout that moves during the build is reported as behind.
  const source = await o.source();
  if (!source) throw new Error("the deploy is refused: the checkout has uncommitted changes under console/, or no git commit, so the deployed commit cannot be recorded. Commit them and deploy again to record the deploy");
  if (o.clientId) await requireSecret(ctx);
  const start = (await readLedger(ctx.paths)).reservations.filter((r) => r.released_at === null);
  const down = CONSOLE_PARTS.filter((p) => start.some((r) => r.what === p.what && r.scale?.state === "down"));
  if (down.length) throw new Error(`the console is scaled down (${down.map((p) => p.what).join("; ")}): a deploy would put it back behind the ledger's back. Bring it back with aws_scale (direction up) once the forecast allows, or run panelator-scheduler console destroy and a new deploy`);
  // Spec 509 AC-6: the earlier reservation alone, covering the parts, is replaced by them at the release point, with no new spend.
  const cents = (x: number) => Math.round(x * 100);
  const earlierOpen = start.find((r) => r.what === EARLIER_CONSOLE_WHAT) ?? null;
  const replacing =
    earlierOpen !== null &&
    !CONSOLE_PARTS.some((p) => start.some((r) => r.what === p.what)) &&
    cents(CONSOLE_PARTS.reduce((a, p) => a + p.up.expected_monthly_usd, 0)) <= cents(earlierOpen.expected_monthly_usd)
      ? earlierOpen
      : null;
  const mine: { id: string; what: string }[] = [];
  let key: string;
  let overrides: string[];
  let stack: Stack | null;
  let earlier: Reservation | null;
  try {
    for (const part of replacing ? [] : CONSOLE_PARTS) {
      if (start.some((r) => r.what === part.what)) continue;
      const r = await reserveSpend(ctx, requestOf(part));
      if (!r.ok) {
        const beside = start.some((x) => x.what === EARLIER_CONSOLE_WHAT);
        throw new Error(`reservation refused: ${r.reason}${beside ? " (the parts were reserved beside the earlier console reservation, which stays open; panelator-scheduler console destroy then console deploy reserves them with nothing held)" : ""}`);
      }
      mine.push({ id: r.id, what: part.what });
    }
    key = (await readKey(o.credentialsPath)) ?? randomBytes(32).toString("hex");
    overrides = [`MaintainerLogin=${o.maintainer}`, `GithubClientId=${o.clientId}`, `ApiKeyHash=${hashOf(key)}`];
    stack = await describeStack(ctx);
    // A stack whose first create failed cannot be updated.
    if (stack?.status === "ROLLBACK_COMPLETE") {
      await deleteStack(ctx);
      stack = null;
    }
    earlier = await openOf(ctx, EARLIER_CONSOLE_WHAT);
  } catch (e) {
    // Spec 322: nothing was launched, so give back what this run reserved.
    await releaseReserved(o, mine);
    throw e;
  }
  // Released last, once nothing but the launch is left: a running stack must never be unreserved (spec 322 AC-2).
  if (replacing) {
    let made: Awaited<ReturnType<typeof replaceSpend>>;
    try {
      made = await replaceSpend(ctx, replacing.id, CONSOLE_PARTS.map(requestOf));
    } catch (e) {
      throw new Error(`reservation refused: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!made.ok) throw new Error(`reservation refused: ${made.reason}`);
    CONSOLE_PARTS.forEach((p, i) => mine.push({ id: made.ids[i], what: p.what }));
  } else if (earlier) await releaseSpend(ctx, earlier.id);
  await deployStack(o, overrides, stack !== null, mine.map((r) => r.id));
  // Spec 324 AC-1: from here on the earlier record may be false.
  await rm(ctx.paths.consoleDeploy, { force: true });
  const out = (await describeStack(ctx))?.outputs;
  if (!out?.BucketName || !out.DistributionId || !out.FunctionName || !out.ConsoleUrl) throw new Error("the stack did not report its outputs");
  const dist = CONSOLE_PARTS.find((p) => p.kind === "cloudfront-distribution")!;
  const part = await openOf(ctx, dist.what);
  if (!part) throw new Error("the distribution's reservation is not open");
  const described = await describeScale(ctx, part.id, partScale(dist, out.DistributionId));
  if (!described.ok) throw new Error(`could not attach the distribution's scale descriptor: ${described.reason}`);
  const built = await o.build();
  await ctx.cli.run(["lambda", "update-function-code", "--function-name", out.FunctionName, "--zip-file", `fileb://${built.lambdaZip}`]);
  await ctx.cli.runText(["s3", "sync", built.appDir, `s3://${out.BucketName}`, "--delete"], { timeoutMs: 10 * 60_000 });
  await ctx.cli.run(["cloudfront", "create-invalidation", "--distribution-id", out.DistributionId, "--paths", "/*"]);
  await mkdir(dirname(o.credentialsPath), { recursive: true });
  await writeFile(o.credentialsPath, JSON.stringify({ api_key: key }), { mode: 0o600 });
  await chmod(o.credentialsPath, 0o600);
  await mkdir(dirname(ctx.paths.consoleDeploy), { recursive: true });
  await writeFile(ctx.paths.consoleDeploy, JSON.stringify({ commit: source.commit, console_tree: source.console_tree, deployed_at: ctx.now().toISOString() }));
  o.print(out.ConsoleUrl);
  return { url: out.ConsoleUrl };
}

/** `console destroy`: delete the stack (emptying the bucket first), then release every part's reservation. */
export async function destroyConsole(ctx: AwsContext): Promise<void> {
  if (!ctx.cli) throw new Error("aws is off: no aws block in agents/scheduler.yaml");
  const stack = await describeStack(ctx); // throws unless the answer is the stack or "no such stack": the reservation stays then
  if (stack?.outputs.BucketName) await ctx.cli.runText(["s3", "rm", `s3://${stack.outputs.BucketName}`, "--recursive"], { timeoutMs: 10 * 60_000 });
  if (stack) await deleteStack(ctx);
  await rm(ctx.paths.consoleDeploy, { force: true });
  const whats = new Set([...CONSOLE_PARTS.map((p) => p.what), EARLIER_CONSOLE_WHAT]);
  for (const r of (await readLedger(ctx.paths)).reservations) if (r.released_at === null && whats.has(r.what)) await releaseSpend(ctx, r.id);
}
