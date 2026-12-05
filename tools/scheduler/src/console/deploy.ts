import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AwsContext } from "../aws/context.ts";
import { readLedger } from "../aws/book.ts";
import { releaseSpend, reserveSpend } from "../aws/ledger.ts";
import type { ConsoleConfig } from "../config.ts";

/**
 * What the console costs a month, in USD (spec 051 AC-7). CloudFront, S3, Lambda, API Gateway and DynamoDB at one user's
 * traffic sit in or near the free tiers; the held change poll is the largest line: about 3,000 requests a day at 25 s each,
 * each reading DynamoDB every 2 seconds (about 40,000 reads a day, on-demand, well under 0.50 USD a month), plus the rest of
 * the lines rounded up. The reservation holds the ledger to it.
 */
export const CONSOLE_MONTHLY_USD = 2;
export const CONSOLE_WHAT = "maintainer console (CloudFront, Lambda, DynamoDB)";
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
}

const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

async function readKey(path: string): Promise<string | null> {
  if (!existsSync(path)) return null;
  const j = JSON.parse(await readFile(path, "utf8")) as { api_key?: unknown };
  return typeof j.api_key === "string" && j.api_key ? j.api_key : null;
}

async function held(ctx: AwsContext): Promise<string | null> {
  const l = await readLedger(ctx.paths);
  return l.reservations.find((r) => r.what === CONSOLE_WHAT && r.released_at === null)?.id ?? null;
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
async function deployStack(o: DeployOptions, overrides: string[], existed: boolean, made: string | null): Promise<void> {
  const { ctx } = o;
  // The events already there belong to earlier attempts; where they cannot be listed, the attempt's start decides.
  const earlier = existed ? await stackEvents(ctx).then((l) => new Set(l.map((e) => e.EventId))).catch(() => null) : new Set<string>();
  const started = ctx.now().getTime();
  try {
    await ctx.cli!.runText(["cloudformation", "deploy", "--stack-name", STACK_NAME, "--template-file", o.templatePath, "--capabilities", "CAPABILITY_NAMED_IAM", "--no-fail-on-empty-changeset", "--parameter-overrides", ...overrides], { timeoutMs: 30 * 60_000 });
  } catch (e) {
    const lines = await failures(ctx, (ev) => (earlier ? !earlier.has(ev.EventId) : Date.parse(ev.Timestamp) >= started));
    for (const line of lines.length ? lines : [(e as Error).message]) o.print(line);
    if (made) {
      // An unreadable status says nothing about what the failure left, so the reservation stays.
      const left = await describeStack(ctx).then((s) => s?.status ?? null).catch(() => "unknown");
      if (left === null || left === "ROLLBACK_COMPLETE") await releaseSpend(ctx, made);
    }
    throw e;
  }
}

/** `console deploy`: reserve inside the cap, then deploy the stack, upload the code and the app. Throws with the reason when refused. */
export async function deployConsole(o: DeployOptions): Promise<{ url: string }> {
  const { ctx } = o;
  if (!ctx.cli) throw new Error("aws is off: no aws block in agents/scheduler.yaml");
  if (o.clientId) await requireSecret(ctx);
  let made: string | null = null;
  if (!(await held(ctx))) {
    const r = await reserveSpend(ctx, { what: CONSOLE_WHAT, expected_monthly_usd: CONSOLE_MONTHLY_USD, why: "The charter requires a secure, hosted, mobile-friendly interface for the maintainer; the console is that interface.", by: "console deploy" });
    if (!r.ok) throw new Error(`reservation refused: ${r.reason}`);
    made = r.id;
  }
  const key = (await readKey(o.credentialsPath)) ?? randomBytes(32).toString("hex");
  const overrides = [`MaintainerLogin=${o.maintainer}`, `GithubClientId=${o.clientId}`, `ApiKeyHash=${hashOf(key)}`];
  let stack = await describeStack(ctx);
  // A stack whose first create failed cannot be updated.
  if (stack?.status === "ROLLBACK_COMPLETE") {
    await deleteStack(ctx);
    stack = null;
  }
  await deployStack(o, overrides, stack !== null, made);
  const out = (await describeStack(ctx))?.outputs;
  if (!out?.BucketName || !out.DistributionId || !out.FunctionName || !out.ConsoleUrl) throw new Error("the stack did not report its outputs");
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

/** `console destroy`: delete the stack (emptying the bucket first), then release the reservation. */
export async function destroyConsole(ctx: AwsContext): Promise<void> {
  if (!ctx.cli) throw new Error("aws is off: no aws block in agents/scheduler.yaml");
  const stack = await describeStack(ctx); // throws unless the answer is the stack or "no such stack": the reservation stays then
  const bucket = stack?.outputs.BucketName;
  if (bucket) await ctx.cli.runText(["s3", "rm", `s3://${bucket}`, "--recursive"], { timeoutMs: 10 * 60_000 });
  if (stack) await deleteStack(ctx);
  const id = await held(ctx);
  if (id) await releaseSpend(ctx, id);
}
