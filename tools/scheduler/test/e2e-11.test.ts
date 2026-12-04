import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDir } from "../src/config.ts";
import { step } from "../src/chain/driver.ts";
import { loadCatalogue, profileNames } from "../src/credentials/catalogue.ts";
import { CredentialStore } from "../src/credentials/store.ts";
import { openIndex } from "../src/events/index.ts";
import { registryActionsCheck } from "../src/actions/index.ts";
import { loadParameterDefinitions } from "../src/parameters/definitions.ts";
import { ParameterStore } from "../src/parameters/store.ts";
import { Scheduler } from "../src/service/loop.ts";
import { EVENT_NAMES } from "../src/standing/events.ts";
import { loadRegistry } from "../src/standing/registry.ts";
import { initializeAgents, readAgentState, writeAgentState } from "../src/standing/state.ts";
import { listClaims } from "../src/state/claims.ts";
import { AMPLE_SPACE, AUTH_FAILED, scripted } from "./helpers/e2e-routes.ts";
import { issue, labelCalls, routes, serviceRecords, setup, settled } from "./helpers/loop-harness.ts";

// Spec 118 AC-7 and AC-8: the outage of 2026-11-26, a harness login that ended under two slots of work.

const PLAN = { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["a.txt"] }] };
const HOUR = 3600_000;

async function world(opts: { slots: number; issues: number[]; filer: boolean }) {
  const listed = opts.issues.map((n) => issue(n));
  const t = await setup([
    ...routes(listed),
    { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: [] }) },
    { method: "GET", path: /^\/repos\/o\/r\/security-advisories$/, reply: () => ({ body: [] }) },
  ], opts.slots);
  const login = { ended: true };
  const run = (ok: unknown) => Array.from({ length: 12 }, () => () => (login.ended ? AUTH_FAILED : ok));
  const adapter = scripted({ plan: run(PLAN), "findings-filer": run({ summary: "triaged", decisions: [] }) });
  const events: { event: string; payload: Record<string, unknown> }[] = [];
  const driverLog: Record<string, unknown>[] = [];
  Object.assign(t.deps, {
    log: (rec: Record<string, unknown>) => { driverLog.push(rec); },
    adapterFor: () => adapter, freeSpace: AMPLE_SPACE,
    emitEvent: async (event: string, payload: Record<string, unknown>) => { events.push({ event, payload }); },
    credentials: { store: new CredentialStore({ dir: join(t.pair.root, "cred-store") }), catalogue: loadCatalogue(join(agentsDir, "credentials.yaml"), { profiles: profileNames(agentsDir), agents: ["action-audit", "charter-reflection", "credential-check", "delivery-reflection", "findings-filer", "infra-health", "meta-reflection"] }), warnDays: 7 },
  });
  if (opts.filer) {
    const all = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
    t.deps.registry = { "findings-filer": all["findings-filer"]! };
    t.deps.parameters = new ParameterStore(t.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), t.deps.cfg, t.deps.registry));
    await initializeAgents(t.paths, t.deps.registry, t.deps.parameters, t.deps.now());
    const state = (await readAgentState(t.paths, "findings-filer"))!;
    await writeAgentState(t.paths, "findings-filer", { ...state, next_run: t.deps.now().toISOString() });
  }
  // One stage run per drive: the real steps up to and including the next run, then the claim as that step left it.
  const scheduler = t.watch(new Scheduler(t.deps, { driveChain: async (d, claim) => {
    const runs = () => adapter.runs.filter((r) => r.input.issue?.number === claim.issue).length;
    const before = runs();
    let c = claim;
    for (let i = 0; i < 4 && runs() === before; i++) c = (await step(d, c)).claim;
    return c;
  } }));
  let now = t.deps.now().getTime();
  const tick = async (afterMs = 0) => {
    now += afterMs;
    t.setNow(new Date(now));
    const info = await scheduler.tick();
    await settled(scheduler);
    return info;
  };
  return { ...t, scheduler, adapter, events, login, tick, driverLog };
}

const queued = (path: string) => (existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const kinds = (paths: Parameters<typeof openIndex>[0], kind: string) => {
  const db = openIndex(paths);
  try { return db.prepare("SELECT issue FROM events WHERE kind = ?").all(kind); } finally { db.close(); }
};

describe("end to end: an ended harness login (spec 118)", () => {
  it("pauses the scheduler, counts nothing against any issue or agent, tells the maintainer once and resumes by itself (AC-7)", async () => {
    const w = await world({ slots: 2, issues: [1, 2, 3], filer: true });
    w.setHarness("HARNESS_AUTH");
    await w.tick();

    const first = w.adapter.ran.length;
    const stageRuns = w.adapter.ran.filter((s) => s === "plan").length;
    expect(stageRuns).toBeGreaterThanOrEqual(1);
    expect(stageRuns).toBeLessThanOrEqual(2);
    const log = (kind: string) => serviceRecords(w.paths).filter((r) => r.kind === kind);
    const transients = () => w.driverLog.filter((r) => r.kind === "stage-transient");
    expect(transients()).toHaveLength(stageRuns);
    for (const l of transients()) expect(l).toMatchObject({ cause: "HARNESS_AUTH" });
    expect(log("host-paused")).toEqual([expect.objectContaining({ cause: "HARNESS_AUTH" })]);
    const claimed = (await listClaims(w.paths)).map((c) => c.issue).sort();
    expect(claimed).toHaveLength(stageRuns);
    expect(w.notifications).toEqual([]);

    // Ten paused ticks over 30 h: longer than the outage ceiling and the liveness window.
    for (let i = 0; i < 10; i++) {
      await w.tick(3 * HOUR);
      if (i === 0) expect(w.notifications.filter((n) => n.label === "host")).toHaveLength(1);
    }
    expect(w.adapter.ran).toHaveLength(first);
    expect((await listClaims(w.paths)).map((c) => c.issue).sort()).toEqual(claimed);
    expect(w.notifications.filter((n) => n.label === "host")).toHaveLength(1);
    expect(w.notifications).toHaveLength(1);
    expect(w.notifications[0]!.text).toContain("claude auth login");
    expect(w.notifications[0]!.text).toContain("cred check claude-login");
    expect(queued(w.paths.findingsQueue).map((f) => f.finding.what)).toEqual(["host outage pauses the scheduler: HARNESS_AUTH"]);
    expect(w.events.filter((e) => e.event === "infra_alarm").map((e) => e.payload.kind)).toEqual(["harness_auth"]);
    expect(kinds(w.paths, "issue.released")).toEqual([]);
    for (const n of [1, 2, 3]) {
      expect(labelCalls(w.gh, n).join()).not.toContain("abandoned");
      expect(existsSync(join(w.paths.escalations, `${n}.json`))).toBe(false);
    }
    for (const c of await listClaims(w.paths)) {
      expect(c.state).toMatchObject({ stage: "plan", attempt: 1, rescues: 0, history: [], chainFailures: null });
      expect(c.outage).toBeUndefined();
    }
    expect(log("transient-outage")).toEqual([]);
    expect((await readAgentState(w.paths, "findings-filer"))!.failures).toBe(0);

    // The maintainer signs in: the next probe tick resumes and the claimed issues go on.
    w.login.ended = false;
    w.setHarness(null);
    await w.tick(HOUR);
    expect(log("host-resumed")).toHaveLength(1);
    const after = await listClaims(w.paths);
    const advanced = after.filter((c) => claimed.includes(c.issue) && c.state.stage === "implement");
    expect(advanced.length).toBeGreaterThanOrEqual(1);
    for (const c of advanced) expect(c.state.history).toEqual([]);
    expect(serviceRecords(w.paths).filter((r) => r.kind === "host-paused")).toHaveLength(1);
    // Each of those ran the plan stage once more, as attempt 1.
    expect(w.adapter.runs.slice(first).filter((r) => r.stage === "plan").length).toBe(advanced.length);
    expect(labelCalls(w.gh, 1).join()).not.toContain("abandoned");
  }, 240_000);

  it("while the harness probe passes, four such runs back off as an outage and count nothing (AC-8)", async () => {
    const w = await world({ slots: 1, issues: [1], filer: false });
    await w.tick();
    for (const wait of [60, 120, 240]) await w.tick(wait * 1000);
    expect(w.adapter.ran).toEqual(["plan", "plan", "plan", "plan"]);
    const [c] = await listClaims(w.paths);
    expect(c!.outage).toMatchObject({ count: 4, retry_at: new Date(w.deps.now().getTime() + 480_000).toISOString() });
    expect(c!.state).toMatchObject({ stage: "plan", attempt: 1, rescues: 0, history: [], chainFailures: null });
    expect(existsSync(join(w.paths.escalations, "1.json"))).toBe(false);
    expect(serviceRecords(w.paths).filter((r) => r.kind === "transient-outage")).toEqual([expect.objectContaining({ cause: "HARNESS_AUTH" })]);
    expect(serviceRecords(w.paths).filter((r) => r.kind === "host-paused")).toEqual([]);
    expect(queued(w.paths.findingsQueue)).toEqual([]);
  }, 120_000);
});
