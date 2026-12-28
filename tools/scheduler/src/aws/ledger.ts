import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { withStateLock } from "../parameters/store.ts";
import { record } from "../events/store.ts";
import { readLedger, readNoticesTolerant, reservedUsd, round, writeLedger, writeNotices, forecastUsd, type Reservation } from "./book.ts";
import { currentCost, judge, refresh } from "./cost.ts";
import { daysInMonth, monthOf, readCap, type AwsContext } from "./context.ts";
import { ensureOn } from "./identity.ts";
import { applyScale, scaleProblem, type ScaleDescriptor } from "./scale.ts";

export interface ReserveRequest {
  what: string;
  expected_monthly_usd: number;
  why: string;
  by: string;
  /** Spec 068 AC-6: how the launcher can make this reservation smaller. */
  scale?: ScaleDescriptor;
}
export type ReserveResult = { ok: true; id: string } | { ok: false; reason: string; shortfall_usd: number };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);

/**
 * Spec 022 AC-6: the one function any code that creates a billable resource calls first. A reservation is written only
 * when AWS is on, the cap is above 0, the forecast is not over the cap and stays at or below it with the reservation
 * added; anything else is refused. A refusal at cap 0 or over the cap becomes a funds request (AC-7); one because AWS is off does not (spec 507).
 */
export async function reserveSpend(ctx: AwsContext, req: ReserveRequest): Promise<ReserveResult> {
  const bad = invalid(req);
  if (bad) return { ok: false, reason: bad, shortfall_usd: 0 };
  const on = await ensureOn(ctx);
  const cap = await readCap(ctx);
  const result = await withStateLock(ctx.paths.awsLedger, async (): Promise<ReserveResult & { forecast: number; reserved: number }> => {
    const ledger = await readLedger(ctx.paths);
    const reserved = reservedUsd(ledger);
    const cost = await currentCost(ctx);
    const now = ctx.now();
    const actual = cost?.actual_usd ?? 0;
    const elapsed = cost?.days_elapsed ?? now.getUTCDate();
    const dim = cost?.days_in_month ?? daysInMonth(now);
    const current = forecastUsd(actual, reserved, elapsed, dim);
    const withIt = forecastUsd(actual, reserved + req.expected_monthly_usd, elapsed, dim);
    const refuse = (reason: string, shortfall: number) => ({ ok: false as const, reason, shortfall_usd: round(shortfall), forecast: current, reserved });
    if (!on) return refuse(`aws is off: ${ctx.state.reason}`, 0);
    if (cap === 0) return refuse("aws_cap_usd is 0: nothing is launched", req.expected_monthly_usd);
    if (current > cap) return refuse(`the forecast ${current} USD is over the cap of ${cap} USD`, withIt - cap);
    if (withIt > cap) return refuse(`the forecast with this reservation, ${withIt} USD, is over the cap of ${cap} USD`, withIt - cap);
    const id = randomUUID();
    const { scale, ...plain } = req;
    const r: Reservation = { id, ...plain, ...(scale ? { scale: { ...scale, state: "up" as const } } : {}), at: now.toISOString(), released_at: null };
    await writeLedger(ctx.paths, { reservations: [...ledger.reservations, r] });
    return { ok: true, id, forecast: withIt, reserved: reserved + req.expected_monthly_usd };
  });
  const base = { what: req.what, expected_monthly_usd: req.expected_monthly_usd, why: req.why, by: req.by };
  if (result.ok) {
    await record(ctx.paths, "aws.reserve", ctx.now(), { id: result.id, ...base, outcome: "reserved" });
    await afterChange(ctx, cap);
    return { ok: true, id: result.id };
  }
  const refusal = { ok: false as const, reason: result.reason, shortfall_usd: result.shortfall_usd };
  await record(ctx.paths, "aws.reserve", ctx.now(), { id: "", ...base, outcome: "refused" });
  // Spec 507: a refusal because AWS is off is no funds request; the aws-access notice stands for it.
  if (on) await fundsRequest(ctx, req, refusal, cap, result.forecast, result.reserved);
  return refusal;
}

export async function releaseSpend(ctx: AwsContext, id: string): Promise<boolean> {
  const released = await withStateLock(ctx.paths.awsLedger, async () => {
    const ledger = await readLedger(ctx.paths);
    const r = ledger.reservations.find((x) => x.id === id && x.released_at === null);
    if (!r) return null;
    r.released_at = ctx.now().toISOString();
    await writeLedger(ctx.paths, ledger);
    return r;
  });
  if (!released) return false;
  await record(ctx.paths, "aws.reserve", ctx.now(), { id, what: released.what, expected_monthly_usd: released.expected_monthly_usd, why: released.why, by: released.by, outcome: "released" });
  await afterChange(ctx, await readCap(ctx));
  return true;
}

/**
 * Spec 509 AC-5: one open reservation is replaced by others that together ask for no more, in one ledger write. The
 * reserved total does not grow, so the forecast is not checked against the cap and no funds request is made. A refusal
 * writes nothing and records nothing. Once the ledger is written, a failure of the events or the refresh does not undo
 * or hide the replacement: the ledger is what the deploy relies on.
 */
export async function replaceSpend(ctx: AwsContext, id: string, reqs: ReserveRequest[]): Promise<{ ok: true; ids: string[] } | { ok: false; reason: string }> {
  for (const req of reqs) {
    const bad = invalid(req);
    if (bad) return { ok: false, reason: bad };
  }
  if (reqs.length === 0) return { ok: false, reason: "nothing to replace the reservation with" };
  const on = await ensureOn(ctx);
  const cap = await readCap(ctx);
  if (!on) return { ok: false, reason: `aws is off: ${ctx.state.reason}` };
  if (cap === 0) return { ok: false, reason: "aws_cap_usd is 0: nothing is launched" };
  const done = await withStateLock(ctx.paths.awsLedger, async () => {
    const ledger = await readLedger(ctx.paths);
    const old = ledger.reservations.find((x) => x.id === id && x.released_at === null);
    if (!old) return { ok: false as const, reason: `reservation ${id} is not open in the ledger` };
    const sum = round(reqs.reduce((a, r) => a + r.expected_monthly_usd, 0));
    if (sum > round(old.expected_monthly_usd)) return { ok: false as const, reason: `the replacements ask for ${sum} USD a month, more than the ${round(old.expected_monthly_usd)} USD of reservation ${id}` };
    const at = ctx.now().toISOString();
    const made: Reservation[] = reqs.map((req) => {
      const { scale, ...plain } = req;
      return { id: randomUUID(), ...plain, ...(scale ? { scale: { ...scale, state: "up" as const } } : {}), at, released_at: null };
    });
    old.released_at = at;
    await writeLedger(ctx.paths, { reservations: [...ledger.reservations, ...made] });
    return { ok: true as const, made, old };
  });
  if (!done.ok) return done;
  try {
    for (const r of done.made) await record(ctx.paths, "aws.reserve", ctx.now(), { id: r.id, what: r.what, expected_monthly_usd: r.expected_monthly_usd, why: r.why, by: r.by, outcome: "reserved" });
    const o = done.old;
    await record(ctx.paths, "aws.reserve", ctx.now(), { id, what: o.what, expected_monthly_usd: o.expected_monthly_usd, why: o.why, by: o.by, outcome: "released" });
    await afterChange(ctx, cap);
  } catch {
    // the ledger already holds the replacement; the next tick's refresh follows it
  }
  return { ok: true, ids: done.made.map((r) => r.id) };
}

/**
 * Spec 140 AC-5: a launcher attaches the descriptor to its open reservation after the launch (the resource's id exists only
 * then). It accepts what `reserveSpend` would have accepted, so the reservation's figure and the cap's check are unchanged.
 * No `aws` call, no event.
 */
export async function describeScale(ctx: AwsContext, id: string, scale: ScaleDescriptor): Promise<{ ok: true } | { ok: false; reason: string }> {
  return withStateLock(ctx.paths.awsLedger, async () => {
    const ledger = await readLedger(ctx.paths);
    const r = ledger.reservations.find((x) => x.id === id && x.released_at === null);
    if (!r) return { ok: false as const, reason: `reservation ${id} is not open in the ledger` };
    const bad = scaleProblem(scale, r.expected_monthly_usd);
    if (bad) return { ok: false as const, reason: bad };
    if (r.scale?.state === "down") return { ok: false as const, reason: `reservation ${id} is scaled down` };
    const next = { ...scale, state: "up" as const };
    if (r.scale && isDeepStrictEqual(r.scale, next)) return { ok: true as const };
    r.scale = next;
    await writeLedger(ctx.paths, ledger);
    return { ok: true as const };
  });
}

/** The forecast follows the ledger at once (AC-5, AC-9). */
export async function afterChange(ctx: AwsContext, cap: number): Promise<void> {
  const cost = await currentCost(ctx);
  if (!cost || cap === 0) return;
  const next = await refresh(ctx, cost, cap);
  await judge(ctx, next, await readNoticesTolerant(ctx, monthOf(ctx.now())), { pulled: false });
}

function invalid(req: ReserveRequest): string | null {
  if (typeof req.expected_monthly_usd !== "number" || !Number.isFinite(req.expected_monthly_usd) || req.expected_monthly_usd < 0) return "expected_monthly_usd must be a number of at least 0";
  if (typeof req.what !== "string" || req.what.length < 10) return "what must be at least 10 characters";
  if (typeof req.why !== "string" || req.why.length < 10) return "why must be at least 10 characters";
  if (typeof req.by !== "string" || !req.by) return "by is required";
  if (req.scale !== undefined) return scaleProblem(req.scale, req.expected_monthly_usd);
  return null;
}

/** AC-7 and spec 068 AC-5: one notification, carrying the contact the recorder writes as the one `maintainer.contact` event. */
async function fundsRequest(ctx: AwsContext, req: ReserveRequest, refusal: { reason: string; shortfall_usd: number }, cap: number, forecast: number, reserved: number): Promise<void> {
  const now = ctx.now();
  const notices = await readNoticesTolerant(ctx, monthOf(now));
  const windowMs = ctx.notifyHours * 3_600_000;
  const last = notices.funds[req.what];
  if (last && now.getTime() - Date.parse(last) < windowMs) return;
  const amount = Math.ceil(refusal.shortfall_usd * 100) / 100;
  const steps = cap === 0
    ? `The cap is 0. To admit this: panelator-scheduler param set aws_cap_usd ${amount}, and set the budget amount in the management account to ${amount} USD.`
    : `To raise the cap: panelator-scheduler param set aws_cap_usd ${round(cap + amount)}, and set the budget amount in the management account (spec 022 section 8, step 3) to the same.`;
  const text = [
    `Amount: ${amount} USD a month`,
    `Purpose: ${req.what} (expected ${req.expected_monthly_usd} USD a month)`,
    `Charter goal: ${req.why}`,
    `Forecast: ${forecast} USD against a cap of ${cap} USD (reserved ${reserved} USD)`,
    `Asked by: ${req.by}`,
    `Refused: ${refusal.reason}`,
    steps,
    "Whoever asked retries the launch once the cap allows it.",
  ].join("\n");
  await ctx.notifier.notify({
    issue: 0, gate: `aws-funds:${slug(req.what)}`, label: "aws-funds", text,
    contact: { kind: "funds", request: { type: "funds", amount_usd: amount, purpose: req.what, charter_goal: req.why } },
  });
  const funds = Object.fromEntries(Object.entries({ ...notices.funds, [req.what]: now.toISOString() }).filter(([, t]) => now.getTime() - Date.parse(t) < windowMs));
  await writeNotices(ctx.paths, { ...notices, funds });
}


/** The forecast of the ledger as it stands, with one reservation's expected cost replaced (spec 022 AC-5). */
async function forecastWith(ctx: AwsContext, ledger: { reservations: Reservation[] }, id: string, expected: number): Promise<number> {
  const cost = await currentCost(ctx);
  const now = ctx.now();
  const reserved = reservedUsd({ reservations: ledger.reservations.map((r) => (r.id === id ? { ...r, expected_monthly_usd: expected } : r)) });
  return forecastUsd(cost?.actual_usd ?? 0, reserved, cost?.days_elapsed ?? now.getUTCDate(), cost?.days_in_month ?? daysInMonth(now));
}

/** Spec 068 AC-7: why `aws_scale` may not move this reservation this way now, or null. */
export async function scaleRefusal(ctx: AwsContext, id: string, direction: unknown): Promise<string | null> {
  const ledger = await readLedger(ctx.paths);
  const r = ledger.reservations.find((x) => x.id === id);
  if (!r) return `reservation ${id} is not in the ledger`;
  if (r.released_at !== null) return `reservation ${id} is released`;
  if (!r.scale) return `reservation ${id} has no scale descriptor`;
  if (direction !== "up" && direction !== "down") return "direction must be up or down";
  if (direction === r.scale.state) return `already ${direction}`;
  if (!(await ensureOn(ctx))) return `aws: off: ${ctx.state.reason}`;
  if (direction === "up") {
    const cap = await readCap(ctx);
    if (cap > 0 && (await forecastWith(ctx, ledger, id, r.scale.up.expected_monthly_usd)) > cap) return "scaling up would put the forecast over the cap";
  }
  return null;
}

/**
 * Spec 068 AC-7: moves a reservation to the other of its two states. The kind's call runs first; the ledger is
 * rewritten only when it succeeded, then the forecast and the alarm state follow the ledger (spec 022 AC-5, AC-9).
 */
export async function scaleSpend(ctx: AwsContext, id: string, direction: "up" | "down"): Promise<void> {
  const before = (await readLedger(ctx.paths)).reservations.find((x) => x.id === id && x.released_at === null);
  if (!before?.scale || !ctx.cli) throw new Error(`reservation ${id} cannot be scaled`);
  try {
    await applyScale(ctx.cli, before.scale, direction);
  } catch (e) {
    throw new Error((e as Error).message.split("\n")[0]);
  }
  const done = await withStateLock(ctx.paths.awsLedger, async () => {
    const ledger = await readLedger(ctx.paths);
    const r = ledger.reservations.find((x) => x.id === id && x.released_at === null);
    if (!r?.scale) return null;
    r.scale = { ...r.scale, state: direction };
    r.expected_monthly_usd = r.scale[direction].expected_monthly_usd;
    await writeLedger(ctx.paths, ledger);
    return r;
  });
  if (!done) throw new Error(`reservation ${id} was released while it was scaled`);
  await record(ctx.paths, "aws.reserve", ctx.now(), { id, what: done.what, expected_monthly_usd: done.expected_monthly_usd, why: done.why, by: done.by, outcome: "scaled", direction });
  await afterChange(ctx, await readCap(ctx));
}
