import { readFileSync, statSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { awsStatus } from "../src/aws/check.ts";
import { awsTick, pull } from "../src/aws/cost.ts";
import { readCost, readLedger, readNotices, readNoticesTolerant } from "../src/aws/book.ts";
import { reserveSpend } from "../src/aws/ledger.ts";
import { StateFileError } from "../src/state/json-file.ts";
import { awsWorld, type AwsWorld } from "./helpers/aws.ts";

const HOUR = 3_600_000;
const advance = (w: AwsWorld, ms: number) => { w.clock.now = new Date(w.clock.now.getTime() + ms); };
const ask = (what = "console hosting on a small instance", usd = 30) => ({ what, expected_monthly_usd: usd, why: "charter: a console the maintainer can reach", by: "spec-e" });
const labels = (w: AwsWorld) => w.notes.map((n) => n.label);
const unreadableLogs = (w: AwsWorld) => w.logs.filter((l) => l.kind === "state-file-unreadable");
const BAD: Record<string, string> = { nul: "\0".repeat(64), empty: "", cut: '{"month":"2026-11","cap80":tr' };
const fresh = (month: string) => ({ month, cap80: false, hit: false, forecast_over: false, forecast_notified_at: null, pull_failures: null, funds: {} });

let world: AwsWorld | undefined;
afterEach(() => { world?.cleanup(); world = undefined; });
const make = async (opts: Parameters<typeof awsWorld>[0] = {}) => (world = await awsWorld(opts));
const corrupt = (w: AwsWorld, kind = "nul") => writeFileSync(w.ctx.paths.awsNotices, BAD[kind]);

describe("readNoticesTolerant (spec 573 AC-1)", () => {
  for (const kind of Object.keys(BAD)) {
    it(`reads a ${kind} file as the fresh notices, logs one record per episode and leaves the file alone`, async () => {
      const w = await make();
      corrupt(w, kind);
      const before = statSync(w.ctx.paths.awsNotices);
      for (let i = 0; i < 3; i++) expect(await readNoticesTolerant(w.ctx, "2026-11")).toEqual(fresh("2026-11"));
      const recs = unreadableLogs(w);
      expect(recs).toHaveLength(1);
      expect(Object.keys(recs[0]).sort()).toEqual(["error", "file", "kind"]);
      expect(recs[0].file).toBe(w.ctx.paths.awsNotices);
      expect(w.ctx.state.noticesUnreadable).toBe(recs[0].error);
      expect(readFileSync(w.ctx.paths.awsNotices, "utf8")).toBe(BAD[kind]);
      expect(statSync(w.ctx.paths.awsNotices).mtimeMs).toBe(before.mtimeMs);
      await expect(readNotices(w.ctx.paths, "2026-11")).rejects.toBeInstanceOf(StateFileError);
    });
  }

  it("ends the episode on a readable or missing read, and logs again on a changed message", async () => {
    const w = await make();
    corrupt(w, "empty");
    await readNoticesTolerant(w.ctx, "2026-11");
    writeFileSync(w.ctx.paths.awsNotices, JSON.stringify(fresh("2026-11")));
    expect(await readNoticesTolerant(w.ctx, "2026-11")).toEqual(fresh("2026-11"));
    expect(w.ctx.state.noticesUnreadable).toBeNull();
    corrupt(w, "empty");
    await readNoticesTolerant(w.ctx, "2026-11");
    expect(unreadableLogs(w)).toHaveLength(2);
    corrupt(w, "nul");
    await readNoticesTolerant(w.ctx, "2026-11");
    expect(unreadableLogs(w)).toHaveLength(3);
  });

  it("returns a missing file's fresh notices without a record, and rejects what is not a StateFileError", async () => {
    const w = await make();
    expect(await readNoticesTolerant(w.ctx, "2026-11")).toEqual(fresh("2026-11"));
    expect(w.logs).toEqual([]);
    const boom = new Error("boom");
    const ctx = { ...w.ctx, paths: { ...w.ctx.paths, get awsNotices(): string { throw boom; } } };
    await expect(readNoticesTolerant(ctx, "2026-11")).rejects.toBe(boom);
  });
});

describe("the callers read through it (spec 573 AC-2, AC-3)", () => {
  for (const kind of Object.keys(BAD)) {
    it(`awsTick pulls with a ${kind} notices file and then replaces it`, async () => {
      const w = await make();
      w.setCost(20);
      corrupt(w, kind);
      const r = await awsTick(w.ctx);
      expect(r).toMatchObject({ actual_usd: 20 });
      expect((await readCost(w.ctx.paths))?.actual_usd).toBe(20);
      expect(w.events("aws.cost")).toHaveLength(1);
      const n = JSON.parse(readFileSync(w.ctx.paths.awsNotices, "utf8"));
      expect(n).toMatchObject({ month: "2026-11", pull_failures: null });
      expect(unreadableLogs(w)).toHaveLength(1);
    });
  }

  it("three no-pull ticks log one record and do not rewrite the file", async () => {
    const w = await make();
    w.setCost(20);
    await awsTick(w.ctx);
    corrupt(w, "empty");
    for (let i = 0; i < 3; i++) expect(await awsTick(w.ctx)).toMatchObject({ actual_usd: 20 });
    expect(unreadableLogs(w)).toHaveLength(1);
    expect(readFileSync(w.ctx.paths.awsNotices, "utf8")).toBe("");
  });

  it("reserveSpend within the cap resolves, and a refused one sends one aws-funds and replaces the file", async () => {
    const w = await make();
    w.setCost(20);
    await awsTick(w.ctx);
    corrupt(w);
    const ok = await reserveSpend(w.ctx, ask());
    expect(ok).toMatchObject({ ok: true });
    expect((await readLedger(w.ctx.paths)).reservations).toHaveLength(1);
    expect(JSON.parse(readFileSync(w.ctx.paths.awsNotices, "utf8")).month).toBe("2026-11");
    corrupt(w);
    const refused = await reserveSpend(w.ctx, ask("a huge instance for the console", 130));
    expect(refused).toMatchObject({ ok: false });
    expect(labels(w)).toEqual(["aws-funds"]);
    expect(Object.keys(JSON.parse(readFileSync(w.ctx.paths.awsNotices, "utf8")).funds)).toEqual(["a huge instance for the console"]);
    // asked again within notifyHours, the file now readable: no second notification
    await reserveSpend(w.ctx, ask("a huge instance for the console", 130));
    expect(labels(w)).toEqual(["aws-funds"]);
  });

  it("what was lost comes again once: aws-cap-80 is sent for the first pull only", async () => {
    const w = await make({ cap: 100 });
    w.setCost(1);
    await awsTick(w.ctx);
    corrupt(w);
    w.setCost(85);
    advance(w, 25 * HOUR);
    await pull(w.ctx);
    expect(labels(w).filter((l) => l === "aws-cap-80")).toHaveLength(1);
    expect(JSON.parse(readFileSync(w.ctx.paths.awsNotices, "utf8")).cap80).toBe(true);
    w.setCost(86);
    advance(w, 25 * HOUR);
    await pull(w.ctx);
    expect(labels(w).filter((l) => l === "aws-cap-80")).toHaveLength(1);
  });
});

describe("panelator-scheduler aws (spec 573 AC-4)", () => {
  it("names the unreadable file in the text output and keeps the JSON keys", async () => {
    const w = await make();
    w.setCost(20);
    await awsTick(w.ctx);
    corrupt(w, "empty");
    const text = await awsStatus(w.ctx, false);
    expect(text.exitCode).toBe(0);
    expect(text.lines).toContain(`notices: unreadable: ${w.ctx.paths.awsNotices}: empty file; read as missing until the next write replaces it`);
    const json = await awsStatus(w.ctx, true);
    expect(json.exitCode).toBe(0);
    expect(JSON.parse(json.lines[0]).pull_failures_today).toBeNull();
    writeFileSync(w.ctx.paths.awsNotices, JSON.stringify(fresh("2026-11")));
    expect((await awsStatus(w.ctx, false)).lines.some((l) => l.startsWith("notices: "))).toBe(false);
  });
});

describe("both notices and ledger unreadable (spec 573 AC-5)", () => {
  it("counts the failed pull, keeps the cost record and replaces the notices", async () => {
    const w = await make();
    w.setCost(20);
    await awsTick(w.ctx);
    const costBefore = readFileSync(w.ctx.paths.awsCost, "utf8");
    corrupt(w);
    writeFileSync(w.ctx.paths.awsLedger, "not json");
    advance(w, 25 * HOUR);
    const r = await awsTick(w.ctx);
    expect(r).toMatchObject({ actual_usd: 20 });
    expect(readFileSync(w.ctx.paths.awsCost, "utf8")).toBe(costBefore);
    const failed = w.logs.filter((l) => l.kind === "aws-pull-failed");
    expect(failed).toHaveLength(1);
    expect(failed[0].failures_today).toBe(1);
    expect(w.events("aws.cost")).toHaveLength(1);
    expect(unreadableLogs(w)).toHaveLength(1);
    expect(unreadableLogs(w)[0].file).toBe(w.ctx.paths.awsNotices);
    expect(JSON.parse(readFileSync(w.ctx.paths.awsNotices, "utf8")).pull_failures.count).toBe(1);
  });
});
