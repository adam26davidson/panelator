// Spec 178: an unreadable standing-agent state file skips that agent, and the tick goes on (issue #719).
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActionLog } from "../src/actions/log.ts";
import { applyAction, loadActionLevels, registryActionsCheck } from "../src/actions/index.ts";
import { agentsDir, defaultConfigPath, loadConfig } from "../src/config.ts";
import { loadParameterDefinitions } from "../src/parameters/definitions.ts";
import { ParameterStore } from "../src/parameters/store.ts";
import { StateFileError } from "../src/state/json-file.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { emit, EVENT_NAMES } from "../src/standing/events.ts";
import { loadRegistry } from "../src/standing/registry.ts";
import { initializeAgents, listAgentStates, pruneRemovedAgents, readAgentState, updateAgentState, writeAgentState, type AgentState } from "../src/standing/state.ts";
import type { StandingDefinition } from "../src/types.ts";
import { issue, routes, settled, setup } from "./helpers/loop-harness.ts";

const NULS = "\u0000".repeat(64);
const NOW = new Date("2026-10-12T12:00:00Z");
const PAST = "2026-10-12T11:00:00.000Z";
const state = (over: Partial<AgentState> = {}): AgentState => ({ last_run: null, next_run: PAST, pending_events: [], paused: false, paused_by: null, failures: 0, ...over });
const fingerprint = (file: string) => ({ bytes: readFileSync(file, "utf8"), mtimeMs: statSync(file).mtimeMs });
const tear = (file: string, text = NULS) => { writeFileSync(file, text); return fingerprint(file); };

const realRegistry = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
const def = (name: string, over: Partial<StandingDefinition> = {}): StandingDefinition => ({ ...realRegistry["findings-filer"]!, name, ...over });

async function world(names: string[]) {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "agent-unreadable-")));
  await ensureStateDirs(paths);
  const registry = Object.fromEntries(names.map((n) => [n, def(n, { trigger: { schedule: "1h", events: ["maintainer_reply"] } })]));
  const cfg = loadConfig(defaultConfigPath);
  const parameters = new ParameterStore(paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), cfg, registry));
  const file = (name: string) => join(paths.agents, `${name}.json`);
  const found: [string, StateFileError][] = [];
  const onUnreadable = (agent: string, error: StateFileError) => { found.push([agent, error]); };
  return { paths, registry, parameters, file, found, onUnreadable };
}
describe("the scans take an error handler (spec 178 AC-1)", () => {
  it("lists every other state and hands the unreadable one to the handler", async () => {
    const w = await world(["aa", "bb"]);
    await writeAgentState(w.paths, "bb", state());
    const before = tear(w.file("aa"));
    expect(await listAgentStates(w.paths, w.onUnreadable)).toEqual({ bb: state() });
    expect(w.found.map(([a, e]) => [a, e.file])).toEqual([["aa", w.file("aa")]]);
    expect(w.found[0]![1]).toBeInstanceOf(StateFileError);
    expect(fingerprint(w.file("aa"))).toEqual(before);
    await expect(listAgentStates(w.paths)).rejects.toBeInstanceOf(StateFileError);
  });

  it("initializes and prunes the others and leaves the unreadable files alone", async () => {
    const w = await world(["aa", "bb", "cc"]);
    await writeAgentState(w.paths, "cc", state({ removed_at: PAST }));
    await writeAgentState(w.paths, "gone", state());
    const registered = tear(w.file("aa")), unregistered = tear(w.file("old"));
    await initializeAgents(w.paths, w.registry, w.parameters, NOW, w.onUnreadable);
    expect((await readAgentState(w.paths, "bb"))!.paused).toBe(false);
    expect((await readAgentState(w.paths, "cc"))!.removed_at).toBeUndefined();
    expect((await readAgentState(w.paths, "gone"))!.removed_at).toBe(NOW.toISOString());
    // The registered file is seen by both scans, the unregistered one by the prune.
    expect(w.found.map(([a]) => a).sort()).toEqual(["aa", "aa", "old"]);
    expect(fingerprint(w.file("aa"))).toEqual(registered);
    expect(fingerprint(w.file("old"))).toEqual(unregistered);

    w.found.length = 0;
    await pruneRemovedAgents(w.paths, w.registry, w.parameters, new Date(NOW.getTime() + 90 * 86400000), w.onUnreadable);
    expect(await readAgentState(w.paths, "gone")).toBeNull();
    expect(w.found.map(([a]) => a).sort()).toEqual(["aa", "old"]);
    expect(fingerprint(w.file("old"))).toEqual(unregistered);

    await expect(initializeAgents(w.paths, w.registry, w.parameters, NOW)).rejects.toBeInstanceOf(StateFileError);
    await expect(pruneRemovedAgents(w.paths, w.registry, w.parameters, NOW)).rejects.toBeInstanceOf(StateFileError);
  });

  it("rejects on any other error, with or without a handler", async () => {
    const w = await world(["aa"]);
    await w.parameters.initialize();
    // Not an agent name: the reader throws a plain Error.
    writeFileSync(join(w.paths.agents, "Bad_Name.json"), "{}");
    for (const handler of [w.onUnreadable, undefined]) {
      await expect(listAgentStates(w.paths, handler)).rejects.toThrow("invalid agent name");
      await expect(initializeAgents(w.paths, w.registry, w.parameters, NOW, handler)).rejects.toThrow("invalid agent name");
      await expect(pruneRemovedAgents(w.paths, w.registry, w.parameters, NOW, handler)).rejects.toThrow("invalid agent name");
    }
    expect(w.found).toEqual([]);
  });
});

describe("events skip the agent (spec 178 AC-4)", () => {
  it("delivers to the subscribers after an unreadable one and leaves its file", async () => {
    const w = await world(["aa", "bb"]);
    await writeAgentState(w.paths, "bb", state());
    const before = tear(w.file("aa"));
    await emit(w.paths, w.registry, "maintainer_reply", { n: 1 }, NOW);
    expect((await readAgentState(w.paths, "bb"))!.pending_events).toEqual([{ event: "maintainer_reply", payload: { n: 1 }, at: NOW.toISOString() }]);
    expect(fingerprint(w.file("aa"))).toEqual(before);
  });

  it("still rejects on any other error from a subscriber's update", async () => {
    const w = await world(["aa", "bb"]);
    await writeAgentState(w.paths, "bb", state());
    await expect(emit(w.paths, w.registry, "maintainer_reply", {}, NOW)).rejects.toThrow("unknown agent aa");
  });

  it("keeps updateAgentState and the actions strict: nothing is written", async () => {
    const w = await world(["aa"]);
    const before = tear(w.file("aa"));
    await expect(updateAgentState(w.paths, "aa", (s) => s)).rejects.toBeInstanceOf(StateFileError);
    const row = await applyAction(
      { paths: w.paths, parameters: w.parameters, log: new ActionLog(w.paths.actionsLog, w.paths), levels: loadActionLevels(join(agentsDir, "actions.yaml")), gh: {} as never, now: () => NOW },
      { kind: "pause_agent", args: { name: "aa" }, agent: "maintainer", run_id: "r", why: "spec 178: pause the agent by hand" },
      "maintainer",
    );
    expect(row.status).not.toBe("applied");
    expect(row.reason).toContain(w.file("aa"));
    expect(fingerprint(w.file("aa"))).toEqual(before);
  });
});

/** A scheduler with two due standing agents, one eligible issue and a recording standing runner. */
async function tickWorld(names: [string, string] = ["findings-filer", "action-audit"]) {
  const t = await setup(routes([issue(1)]), 3);
  const registry = Object.fromEntries(names.map((n) => [n, realRegistry[n]!]));
  const parameters = new ParameterStore(t.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), t.deps.cfg, registry));
  const launched: string[] = [];
  t.deps.registry = registry;
  t.deps.parameters = parameters;
  t.deps.runStanding = async (_d, d) => { launched.push(d.name); };
  mkdirSync(t.paths.agents, { recursive: true });
  for (const n of names) await writeAgentState(t.paths, n, state());
  const file = (name: string) => join(t.paths.agents, `${name}.json`);
  const tick = async () => {
    const info = await t.s.tick();
    // The chain stub's claim stays; only the runs in flight have to end.
    await settled(t.s);
    return info;
  };
  const records = (kind: string) => readFileSync(t.paths.serviceLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>).filter((r) => r.kind === kind);
  return { ...t, registry, launched, file, tick, records };
}

describe("the tick skips the agent and goes on (spec 178 AC-2, AC-8)", () => {
  it("claims the issue and launches the other agent over a NUL-filled state file", async () => {
    const t = await tickWorld();
    const before = tear(t.file("findings-filer"));
    const info = await t.tick();
    expect(info.errors.filter((e) => e.includes(t.file("findings-filer")))).toEqual([]);
    expect(info.claimed).toEqual([1]);
    expect(t.started).toEqual([1]);
    expect(info.standing).toEqual(["action-audit"]);
    expect(t.launched).toEqual(["action-audit"]);
    expect(fingerprint(t.file("findings-filer"))).toEqual(before);
  }, 60_000);
});

describe("one record per episode (spec 178 AC-3)", () => {
  it("records a file once until it is repaired or its error changes", async () => {
    const t = await tickWorld();
    const file = t.file("findings-filer");
    tear(file);
    const records = () => t.records("state-file-unreadable").map(({ at: _at, ...r }) => r);
    const first = { kind: "state-file-unreadable", file, error: `${file}: 64 leading NUL bytes`, agent: "findings-filer" };
    for (let i = 0; i < 3; i++) await t.tick();
    expect(records()).toEqual([first]);

    await writeAgentState(t.paths, "findings-filer", state());
    t.launched.length = 0;
    await t.tick();
    expect(t.launched).toContain("findings-filer");
    expect(records()).toEqual([first]);

    tear(file);
    await t.tick();
    expect(records()).toEqual([first, first]);

    tear(file, "");
    await t.tick();
    expect(records()).toEqual([first, first, { ...first, error: `${file}: empty file` }]);
    const label = "state-file:agents/findings-filer.json";
    expect(t.notifications.map((n) => n.label)).toEqual([label, label, label]);
  }, 60_000);
});

describe("infra health's own file is a notification (spec 178 AC-7)", () => {
  it("notifies once over three ticks, with the file, the error and the repair", async () => {
    const t = await tickWorld(["infra-health", "action-audit"]);
    const file = t.file("infra-health");
    tear(file);
    for (let i = 0; i < 3; i++) await t.tick();
    expect(t.launched).not.toContain("infra-health");
    expect(t.notifications).toEqual([{ issue: 0, gate: "infra", label: "state-file:agents/infra-health.json", text: expect.any(String) }]);
    const { text } = t.notifications[0]!;
    for (const part of [file, `${file}: 64 leading NUL bytes`, "not launched", "events", "by hand", "`paused`", "`paused_by`", "pause_agent", "resume_agent", "`next_run`", "`pending_events`", "`failures` 0", "`last_run` null", "Do not remove"]) expect(text).toContain(part);
  }, 60_000);

  it("retries a failed notification once on a later tick", async () => {
    const t = await tickWorld(["infra-health", "action-audit"]);
    tear(t.file("infra-health"));
    let attempts = 0;
    t.deps.notifier = { notify: async () => { if (attempts++ === 0) throw new Error("channel down"); } };
    for (let i = 0; i < 3; i++) expect((await t.tick()).errors).toEqual([]);
    expect(attempts).toBe(2);
    expect(t.records("error").map((r) => r.error)).toEqual(["notify state file: channel down"]);
    expect(t.records("state-file-unreadable")).toHaveLength(1);
    expect(t.launched).toContain("action-audit");
  }, 60_000);

  it("tries every tick when every call rejects, logging the failure once", async () => {
    const t = await tickWorld(["infra-health", "action-audit"]);
    tear(t.file("infra-health"));
    let attempts = 0;
    t.deps.notifier = { notify: async () => { attempts++; throw new Error("channel down"); } };
    for (let i = 0; i < 3; i++) expect((await t.tick()).errors).toEqual([]);
    expect(attempts).toBe(3);
    expect(t.records("error")).toHaveLength(1);
  }, 60_000);
});

describe("every unreadable agent file is a notification (spec 435 AC-1, AC-3)", () => {
  it("notifies once for a file of an agent that is not infra health", async () => {
    const t = await tickWorld();
    tear(t.file("findings-filer"));
    for (let i = 0; i < 3; i++) await t.tick();
    expect(t.notifications).toHaveLength(1);
    expect(t.notifications[0]!.label).toBe("state-file:agents/findings-filer.json");
  }, 60_000);

  it("notifies once per file with different labels", async () => {
    const t = await tickWorld();
    tear(t.file("findings-filer"));
    tear(t.file("action-audit"));
    await t.tick();
    expect(new Set(t.notifications.map((n) => n.label)).size).toBe(2);
    expect(t.notifications).toHaveLength(2);
  }, 60_000);

  it("notifies for an unregistered name", async () => {
    const t = await tickWorld();
    tear(t.file("ghost"));
    await t.tick();
    expect(t.notifications).toHaveLength(1);
    expect(t.notifications[0]!.label).toBe("state-file:agents/ghost.json");
    expect(t.notifications[0]!.text).toContain("No registered agent");
  }, 60_000);

  it("clears the label on repair and notifies again for the next episode", async () => {
    const t = await tickWorld();
    const calls: string[] = [];
    t.deps.notifier = { notify: async (n) => { calls.push(`notify ${n.label}`); }, clear: async (n) => { calls.push(`clear ${n.label}`); } };
    const label = "state-file:agents/findings-filer.json";
    tear(t.file("findings-filer"));
    await t.tick();
    await writeAgentState(t.paths, "findings-filer", state());
    await t.tick();
    tear(t.file("findings-filer"));
    await t.tick();
    expect(calls).toEqual([`notify ${label}`, `clear ${label}`, `notify ${label}`]);
    expect(t.records("state-file-unreadable")).toHaveLength(2);
  }, 60_000);

  it("writes a rejecting clear as an error record", async () => {
    const t = await tickWorld();
    t.deps.notifier = { notify: async () => {}, clear: async () => { throw new Error("no clear"); } };
    tear(t.file("findings-filer"));
    await t.tick();
    await writeAgentState(t.paths, "findings-filer", state());
    expect((await t.tick()).errors).toEqual([]);
    expect(t.records("error").map((r) => r.error)).toEqual(["clear state file: no clear"]);
  }, 60_000);
});
