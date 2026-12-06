import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AwsContext } from "../aws/context.ts";
import { readLedger, type Reservation } from "../aws/book.ts";
import { describeScale, releaseSpend, reserveSpend } from "../aws/ledger.ts";
import type { ScaleDescriptor, ScaleSetting } from "../aws/scale.ts";
import type { ConsoleConfig } from "../config.ts";

/**
 * What the console costs a month, in USD (spec 051 AC-7). CloudFront, S3, Lambda, API Gateway and DynamoDB at one user's
 * traffic sit in or near the free tiers; the held change poll is the largest line: about 3,000 requests a day at 25 s each,
 * each reading DynamoDB every 2 seconds (about 40,000 reads a day, on-demand, well under 0.50 USD a month), plus a hosted
 * zone at 0.50 USD when a domain is used, plus the rest of the lines rounded up. The reservation holds the ledger to it.
 */
export const CONSOLE_MONTHLY_USD = 2;
/** The Route 53 hosted zone a domain adds, in USD a month (added to the reservation). */
export const DOMAIN_MONTHLY_USD = 0.5;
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
 * - API: Lambda invocations, the HTTP API requests (the held change poll, about 90,000 a month at 1 USD a million) and logs: 0.80.
 *   Down (reserved concurrency 0) the function runs nothing but the scheduler's push and poll still reach the HTTP API; the poller
 *   backs off to 60 s on failure, at most about 45,000 requests a month: 0.10.
 * - Table: on demand, about 1.2 million reads a month for the poll plus the snapshot writes: 0.80. Provisioned at 1 read and 1
 *   write unit it lists at about 0.57 USD a month without the free tier: 0.60.
 * - Distribution: CloudFront and the bucket's reads: 0.40. Disabled it serves nothing and only the app's storage remains: 0.05.
 */
export const CONSOLE_PARTS: readonly ConsolePart[] = [
  { what: "maintainer console: API function (Lambda, HTTP API)", kind: "lambda-concurrency", id: CONSOLE_FUNCTION_NAME, up: { expected_monthly_usd: 0.8, setting: { reserved_concurrency: 5 } }, down: { expected_monthly_usd: 0.1, setting: { reserved_concurrency: 0 } } },
  { what: "maintainer console: table (DynamoDB)", kind: "dynamodb-throughput", id: CONSOLE_TABLE_NAME, up: { expected_monthly_usd: 0.8, setting: { billing_mode: "PAY_PER_REQUEST" } }, down: { expected_monthly_usd: 0.6, setting: { billing_mode: "PROVISIONED", read_capacity_units: 1, write_capacity_units: 1 } } },
  { what: "maintainer console: distribution (CloudFront, S3)", kind: "cloudfront-distribution", id: null, up: { expected_monthly_usd: 0.4, setting: { enabled: true } }, down: { expected_monthly_usd: 0.05, setting: { enabled: false } } },
];
const round2 = (n: number) => Math.round(n * 100) / 100;
/** The part's descriptor for resource `id`; while deploy takes a domain, the hosted zone's figure is added to both states of the distribution. */
export function partScale(part: ConsolePart, id: string, domain: boolean): ScaleDescriptor {
  const extra = domain && part.kind === "cloudfront-distribution" ? DOMAIN_MONTHLY_USD : 0;
  return { kind: part.kind, id, up: { ...part.up, expected_monthly_usd: round2(part.up.expected_monthly_usd + extra) }, down: { ...part.down, expected_monthly_usd: round2(part.down.expected_monthly_usd + extra) } };
}
const WHY = "The charter requires a secure, hosted, mobile-friendly interface for the maintainer; the console is that interface.";
export const STACK_NAME = "panelator-console";

export interface DeployOptions {
  ctx: AwsContext;
  console?: ConsoleConfig;
  /** The maintainer login and the OAuth client id (empty before the OAuth app exists). */
  maintainer: string;
  clientId: string;
  credentialsPath: string;
  domain?: string;
  hostedZoneId?: string;
  templatePath: string;
  /** Builds the app and the Lambda bundle; returns the directory of the app and the zip of the function. */
  build: () => Promise<{ appDir: string; lambdaZip: string }>;
  print: (line: string) => void;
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

/**
 * The stack's outputs, or null when the stack does not exist. Any other failure (an expired SSO session, the network,
 * throttling) is thrown: it says nothing about whether the stack exists.
 */
async function outputs(ctx: AwsContext): Promise<Record<string, string> | null> {
  try {
    const r = (await ctx.cli!.run(["cloudformation", "describe-stacks", "--stack-name", STACK_NAME])) as { Stacks?: { Outputs?: { OutputKey: string; OutputValue: string }[] }[] };
    return Object.fromEntries((r.Stacks?.[0]?.Outputs ?? []).map((o) => [o.OutputKey, o.OutputValue]));
  } catch (e) {
    if (/does not exist/i.test((e as Error).message)) return null;
    throw e;
  }
}

/** `console deploy`: reserve inside the cap, then deploy the stack, upload the code and the app. Throws with the reason when refused. */
export async function deployConsole(o: DeployOptions): Promise<{ url: string }> {
  const { ctx } = o;
  if (!ctx.cli) throw new Error("aws is off: no aws block in agents/scheduler.yaml");
  // CloudFront takes certificates only from us-east-1 and the console is one stack, so a domain needs that region.
  if (o.domain && ctx.config?.region !== "us-east-1") throw new Error(`a domain needs the aws region us-east-1 (CloudFront takes certificates only from there); the configured region is ${ctx.config?.region ?? "unset"}`);
  const domain = !!o.domain;
  const start = (await readLedger(ctx.paths)).reservations.filter((r) => r.released_at === null);
  const down = CONSOLE_PARTS.filter((p) => start.some((r) => r.what === p.what && r.scale?.state === "down"));
  if (down.length) throw new Error(`the console is scaled down (${down.map((p) => p.what).join("; ")}): a deploy would put it back behind the ledger's back. Bring it back with aws_scale (direction up) once the forecast allows, or run panelator-scheduler console destroy and a new deploy`);
  const mine: string[] = [];
  for (const part of CONSOLE_PARTS) {
    if (start.some((r) => r.what === part.what)) continue;
    const up = partScale(part, part.id ?? "pending", domain).up.expected_monthly_usd;
    const r = await reserveSpend(ctx, { what: part.what, expected_monthly_usd: up, why: WHY, by: "console deploy", ...(part.id ? { scale: partScale(part, part.id, domain) } : {}) });
    if (!r.ok) {
      for (const id of mine) await releaseSpend(ctx, id);
      const earlier = start.some((x) => x.what === EARLIER_CONSOLE_WHAT);
      throw new Error(`reservation refused: ${r.reason}${earlier ? " (the parts were reserved beside the earlier console reservation, which stays open; panelator-scheduler console destroy then console deploy reserves them with nothing held)" : ""}`);
    }
    mine.push(r.id);
  }
  const earlier = await openOf(ctx, EARLIER_CONSOLE_WHAT);
  if (earlier) await releaseSpend(ctx, earlier.id);
  const key = (await readKey(o.credentialsPath)) ?? randomBytes(32).toString("hex");
  const overrides = [`MaintainerLogin=${o.maintainer}`, `GithubClientId=${o.clientId}`, `ApiKeyHash=${hashOf(key)}`, ...(o.domain ? [`DomainName=${o.domain}`, `HostedZoneId=${o.hostedZoneId ?? ""}`] : [])];
  await ctx.cli.runText(["cloudformation", "deploy", "--stack-name", STACK_NAME, "--template-file", o.templatePath, "--capabilities", "CAPABILITY_NAMED_IAM", "--no-fail-on-empty-changeset", "--parameter-overrides", ...overrides], { timeoutMs: 30 * 60_000 });
  const out = await outputs(ctx);
  if (!out?.BucketName || !out.DistributionId || !out.FunctionName || !out.ConsoleUrl) throw new Error("the stack did not report its outputs");
  const dist = CONSOLE_PARTS.find((p) => p.kind === "cloudfront-distribution")!;
  const part = await openOf(ctx, dist.what);
  if (!part) throw new Error("the distribution's reservation is not open");
  const described = await describeScale(ctx, part.id, partScale(dist, out.DistributionId, domain));
  if (!described.ok) throw new Error(`could not attach the distribution's scale descriptor: ${described.reason}`);
  const built = await o.build();
  await ctx.cli.run(["lambda", "update-function-code", "--function-name", out.FunctionName, "--zip-file", `fileb://${built.lambdaZip}`]);
  await ctx.cli.runText(["s3", "sync", built.appDir, `s3://${out.BucketName}`, "--delete"], { timeoutMs: 10 * 60_000 });
  await ctx.cli.run(["cloudfront", "create-invalidation", "--distribution-id", out.DistributionId, "--paths", "/*"]);
  await mkdir(dirname(o.credentialsPath), { recursive: true });
  await writeFile(o.credentialsPath, JSON.stringify({ api_key: key }), { mode: 0o600 });
  await chmod(o.credentialsPath, 0o600);
  o.print(out.ConsoleUrl);
  return { url: out.ConsoleUrl };
}

/** `console destroy`: delete the stack (emptying the bucket first), then release every part's reservation. */
export async function destroyConsole(ctx: AwsContext): Promise<void> {
  if (!ctx.cli) throw new Error("aws is off: no aws block in agents/scheduler.yaml");
  const out = await outputs(ctx); // throws unless the answer is the stack's outputs or "no such stack": the reservation stays then
  if (out?.BucketName) await ctx.cli.runText(["s3", "rm", `s3://${out.BucketName}`, "--recursive"], { timeoutMs: 10 * 60_000 });
  if (out) {
    await ctx.cli.run(["cloudformation", "delete-stack", "--stack-name", STACK_NAME]);
    await ctx.cli.runText(["cloudformation", "wait", "stack-delete-complete", "--stack-name", STACK_NAME], { timeoutMs: 30 * 60_000 });
  }
  const whats = new Set([...CONSOLE_PARTS.map((p) => p.what), EARLIER_CONSOLE_WHAT]);
  for (const r of (await readLedger(ctx.paths)).reservations) if (r.released_at === null && whats.has(r.what)) await releaseSpend(ctx, r.id);
}
