import { describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentsDir } from "../src/config.ts";
import { Episodes, stateFileLabel, stateFileNotification } from "../src/service/state-file-notice.ts";
import { routes, setup } from "./helpers/loop-harness.ts";
import { awsWorld } from "./helpers/aws.ts";

const ROOT = "/state";
const MSG = "/state/x.json: 64 leading NUL bytes";

describe("the label and texts (spec 435 AC-4)", () => {
  it("labels by the path relative to the state root", () => {
    expect(stateFileLabel(ROOT, "/state/agents/findings-filer.json")).toBe("state-file:agents/findings-filer.json");
    expect(stateFileLabel(ROOT, "/state/aws/ledger.json")).toBe("state-file:aws/ledger.json");
    expect(stateFileNotification(ROOT, "aws-cost", "/state/aws/cost.json", MSG)).toMatchObject({ issue: 0, gate: "infra", label: "state-file:aws/cost.json" });
  });

  const has = (text: string, parts: string[]) => { for (const p of parts) expect(text).toContain(p); };
  it("names the registered agent's repair", () => {
    const { text } = stateFileNotification(ROOT, "registered-agent", "/state/agents/a.json", MSG, "a");
    has(text, ["/state/agents/a.json", MSG, "not launched", "events", "by hand", "`paused`", "`paused_by`", "pause_agent", "resume_agent", "`next_run`", "`pending_events`", "`failures` 0", "`last_run` null", "Do not remove"]);
  });
  it("names the unregistered file's repair", () => {
    const { text } = stateFileNotification(ROOT, "unregistered-agent", "/state/agents/old.json", MSG, "old");
    has(text, ["/state/agents/old.json", MSG, "No registered agent", "nothing waits on it", "remove the file by hand"]);
  });
  it("names the ledger's repair", () => {
    const { text } = stateFileNotification(ROOT, "aws-ledger", "/state/aws/ledger.json", MSG);
    has(text, ["/state/aws/ledger.json", MSG, "every tick and every reservation request fail", "Never remove", "open reservations", "restore it from the account's resources"]);
  });
  it("names the cost record's repair", () => {
    const { text } = stateFileNotification(ROOT, "aws-cost", "/state/aws/cost.json", MSG);
    has(text, ["/state/aws/cost.json", MSG, "every tick and every reservation request fail", "remove it by hand", "next cost pull writes a new one"]);
  });
});

describe("the episode memory (spec 435 AC-3)", () => {
  it("begins, repeats, changes and ends", () => {
    const e = new Episodes();
    e.newTick();
    expect(e.observe("f", "a")).toBe(true);
    expect(e.observe("f", "a")).toBe(false);
    expect(e.due("f")).toBe(true);
    expect(e.due("f")).toBe(false);
    e.newTick();
    expect(e.due("f")).toBe(true);
    e.markSent("f");
    e.newTick();
    expect(e.due("f")).toBe(false);
    expect(e.observe("f", "b")).toBe(true);
    expect(e.markFailed("f")).toBe(true);
    expect(e.markFailed("f")).toBe(false);
    expect(e.end("f")).toEqual({ existed: true, sent: false });
    expect(e.end("f")).toEqual({ existed: false, sent: false });
  });
});

describe("the tick reads the AWS files (spec 435 AC-2, AC-3)", () => {
  const NULS = "\0".repeat(64);
  async function awsSetup(opts: Parameters<typeof awsWorld>[0] = {}) {
    const h = await setup(routes([]));
    const w = await awsWorld({ start: "2026-10-12T12:00:00Z", ...opts });
    const { ParameterStore } = await import("../src/parameters/store.ts");
    const { loadParameterDefinitions } = await import("../src/parameters/definitions.ts");
    const { loadRegistry } = await import("../src/standing/registry.ts");
    const { EVENT_NAMES } = await import("../src/standing/events.ts");
    const { registryActionsCheck } = await import("../src/actions/index.ts");
    h.deps.registry = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
    h.deps.parameters = new ParameterStore(h.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), h.deps.cfg, h.deps.registry));
    for (const def of Object.values(h.deps.registry)) def.trigger = { cron: "0 0 1 1 *" } as never;
    w.ctx.paths = h.paths;
    w.ctx.parameters = h.deps.parameters;
    w.ctx.notifier = h.deps.notifier;
    h.deps.aws = w.ctx;
    w.ctx.now = () => w.clock.now;
    mkdirSync(join(h.paths.root, "aws"), { recursive: true });
    const records = (kind: string) => readFileSync(h.paths.serviceLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>).filter((r) => r.kind === kind);
    return { ...h, w, records };
  }
  const fp = (f: string) => ({ b: readFileSync(f, "utf8"), m: statSync(f).mtimeMs });

  it("reports an unreadable ledger and cost record once, ledger first, and changes nothing", async () => {
    const t = await awsSetup();
    t.allowErrors(/^aws: /);
    writeFileSync(t.paths.awsLedger, NULS);
    writeFileSync(t.paths.awsCost, "");
    const before = [fp(t.paths.awsLedger), fp(t.paths.awsCost)];
    for (let i = 0; i < 3; i++) expect((await t.s.tick()).errors.some((e) => e.startsWith("aws: "))).toBe(true);
    const recs = t.records("state-file-unreadable");
    expect(recs.map((r) => r.file)).toEqual([t.paths.awsLedger, t.paths.awsCost]);
    expect(recs.every((r) => !("agent" in r))).toBe(true);
    expect(t.notifications.map((n) => n.label)).toEqual(["state-file:aws/ledger.json", "state-file:aws/cost.json"]);
    expect([fp(t.paths.awsLedger), fp(t.paths.awsCost)]).toEqual(before);
  }, 60_000);

  it("reads nothing without a config", async () => {
    const t = await awsSetup({ config: null });
    writeFileSync(t.paths.awsLedger, NULS);
    await t.s.tick();
    expect(t.records("state-file-unreadable")).toEqual([]);
    expect(t.notifications).toEqual([]);
  }, 60_000);

  it("clears the ledger's label once when it reads again", async () => {
    const t = await awsSetup();
    t.allowErrors(/^aws: /);
    const calls: string[] = [];
    t.deps.notifier = { notify: async (n) => { calls.push(`notify ${n.label}`); }, clear: async (n) => { calls.push(`clear ${n.label}`); } };
    writeFileSync(t.paths.awsLedger, NULS);
    await t.s.tick();
    writeFileSync(t.paths.awsLedger, JSON.stringify({ reservations: [] }));
    await t.s.tick();
    await t.s.tick();
    expect(calls).toEqual(["notify state-file:aws/ledger.json", "clear state-file:aws/ledger.json"]);
  }, 60_000);
  it("ending an agent file's episode leaves the ledger's episode alone", async () => {
    const t = await awsSetup();
    t.allowErrors(/^aws: /);
    const calls: string[] = [];
    t.deps.notifier = { notify: async (n) => { calls.push(`notify ${n.label}`); }, clear: async (n) => { calls.push(`clear ${n.label}`); } };
    const agentFile = join(t.paths.agents, "findings-filer.json");
    mkdirSync(t.paths.agents, { recursive: true });
    writeFileSync(agentFile, NULS);
    writeFileSync(t.paths.awsLedger, NULS);
    await t.s.tick();
    rmSync(agentFile);
    await t.s.tick();
    await t.s.tick();
    expect(calls).toEqual(["notify state-file:agents/findings-filer.json", "notify state-file:aws/ledger.json", "clear state-file:agents/findings-filer.json"]);
    expect(t.records("state-file-unreadable").filter((r) => r.file === t.paths.awsLedger)).toHaveLength(1);
  }, 60_000);
});
