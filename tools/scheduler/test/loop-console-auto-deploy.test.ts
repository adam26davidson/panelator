import { describe, expect, it } from "vitest";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { newAwsState } from "../src/aws/context.ts";
import { writeLedger } from "../src/aws/book.ts";
import { CONSOLE_PARTS } from "../src/console/deploy.ts";
import { ConsoleAutoDeploy } from "../src/console/auto-deploy.ts";
import { CONSOLE_DEPLOY_HOLD_MS } from "../src/service/loop.ts";
import { git } from "./helpers/repo-pair.ts";
import { routes, serviceRecords, setup, updateMain } from "./helpers/loop-harness.ts";

async function withDeploy() {
  const h = await setup(routes([]));
  mkdirSync(join(h.pair.repo, "console"), { recursive: true });
  writeFileSync(join(h.pair.repo, "console", "a.txt"), "1\n");
  git(h.pair.repo, "add", "-A");
  git(h.pair.repo, "commit", "-qm", "console");
  git(h.pair.repo, "push", "-q", "origin", "main");
  await writeLedger(h.paths, { reservations: CONSOLE_PARTS.map((p, i) => ({ id: `r${i}`, what: p.what, expected_monthly_usd: 1, why: "the console is deployed", by: "t", at: "2026-10-01T00:00:00Z", released_at: null })) } as never);
  const parameters = { read: async () => ({ value: true }) };
  const ctx = { paths: h.paths, state: { ...newAwsState(), on: true }, parameters, notifier: h.deps.notifier, now: h.deps.now, log: () => {}, quietIdentity: true } as never;
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let deploys = 0;
  const step = new ConsoleAutoDeploy({
    repoDir: h.pair.repo, paths: { ...h.paths, worktrees: h.pair.worktrees }, ctx, maintainer: "me", clientId: "", credentialsPath: "/c.json", parameters,
    deployConsole: (async () => { deploys++; await held; return { url: "u" }; }) as never,
    build: async (wt) => ({ appDir: wt, lambdaZip: wt }), check: async () => ({ ok: true, lines: [] }),
    now: h.deps.now, wait: async () => {}, log: (r) => h.deps.serviceLog.write(r), appendFindings: (async () => ({ queued: 0, rejected: [] })) as never,
    freeSpace: async () => ({ bytes: 1e12, inodes: 1e9 }),
  });
  h.deps.aws = { paths: h.paths, state: newAwsState(), parameters, notifier: h.deps.notifier, now: h.deps.now, log: () => {}, quietIdentity: true } as never;
  h.deps.consoleAutoDeploy = step;
  return { ...h, step, release, deploys: () => deploys };
}
const restarts = (h: { started: number[] }) => h.started.filter((n) => n === -1).length;

describe("the console auto deploy in the loop (spec 367 AC-1, AC-5)", () => {
  it("(a) a tick starts one deploy without waiting for it, and a second tick starts none", async () => {
    const h = await withDeploy();
    await h.s.tick();
    expect(h.step.inFlight).not.toBeNull();
    await new Promise((r) => setTimeout(r, 300));
    await h.s.tick();
    expect(h.deploys()).toBe(1);
    h.release();
    await h.step.inFlight;
  }, 30_000);

  it("(a) a tick whose fetch failed does not call the step", async () => {
    const h = await withDeploy();
    h.deps.fetchOrigin = async () => { throw new Error("offline"); };
    h.allowErrors(/offline|freshness/);
    await h.s.tick().catch(() => {});
    expect(h.step.inFlight).toBeNull();
    expect(h.deploys()).toBe(0);
  }, 30_000);

  it("(b) a pending update does not restart while the deploy is in flight, and does once it ends", async () => {
    const h = await withDeploy();
    await h.s.tick();
    await new Promise((r) => setTimeout(r, 300));
    expect(h.deploys()).toBe(1);
    updateMain(h.deps, "urgent");
    const t = await h.s.tick();
    expect(t.restartPending).toBe(true);
    await h.s.tick();
    expect(restarts(h)).toBe(0);
    const flight = h.step.inFlight!;
    h.release();
    await flight;
    await new Promise((r) => setTimeout(r, 100));
    expect(restarts(h)).toBe(1);
  }, 30_000);

  it("(c) after 3 hours the deploy no longer holds the restart", async () => {
    const h = await withDeploy();
    await h.s.tick();
    await new Promise((r) => setTimeout(r, 300));
    updateMain(h.deps, "urgent");
    await h.s.tick();
    expect(restarts(h)).toBe(0);
    h.setNow(new Date(Date.parse("2026-10-12T12:00:00Z") + CONSOLE_DEPLOY_HOLD_MS + 1000));
    await h.s.tick();
    expect(restarts(h)).toBe(1);
    h.release();
    await h.step.inFlight;
  }, 30_000);

  it("(d) with a restart pending before any deploy, one waiting line and no deploy", async () => {
    const h = await withDeploy();
    updateMain(h.deps, "ordinary");
    await h.s.tick();
    await h.s.tick();
    expect(h.deploys()).toBe(0);
    const waiting = serviceRecords(h.paths).filter((r) => r.kind === "console-deploy");
    expect(waiting).toEqual([expect.objectContaining({ status: "waiting", reason: "restart pending" })]);
  }, 30_000);
});
