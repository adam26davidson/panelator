// Spec 581: inspect real pi commands, but execute only the local scripted harness.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registryActionsCheck } from "../src/actions/index.ts";
import { piAdapter } from "../src/adapters/pi.ts";
import type { Adapter, Command, StageRun } from "../src/adapters/types.ts";
import { agentsDir } from "../src/config.ts";
import { planLaunch } from "../src/quota/book.ts";
import * as profiles from "../src/profiles/resolve.ts";
import { EVENT_NAMES } from "../src/standing/events.ts";
import { loadRegistry } from "../src/standing/registry.ts";
import { runStandingAgent } from "../src/standing/run.ts";
import { readAgentState } from "../src/standing/state.ts";
import type { StandingDefinition } from "../src/types.ts";
import { standingWorld } from "./helpers/e2e-routes.ts";

// Only launch decisions are controlled; quota accounting and release remain real.
// This mock is file-local: it must not change the existing quota-policy tests.
vi.mock("../src/quota/book.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/quota/book.ts")>(),
  planLaunch: vi.fn(),
}));

const definitions = Object.values(loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml"))));
const selectedModel = "openai/standing-tools-fixture";
const summary = "standing tool-selection fixture completed";
type ProfileCase = "none" | "backend";
type LaunchCase = "direct" | "harness-change";
interface Capture { selected: "pi" | "claude"; run: StageRun; command: Command }

beforeEach(() => {
  vi.mocked(planLaunch).mockReset();
  // Observe the actual resolved object without replacing profile resolution.
  vi.spyOn(profiles, "resolveProfile");
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => vi.doUnmock("../src/quota/book.ts"));

async function fixture(registered: StandingDefinition, profile: ProfileCase, launch: LaunchCase) {
  const world = await standingWorld({ [registered.name]: [{ summary, actions: [], findings: [] }] });
  const def: StandingDefinition = {
    ...registered,
    prompt: "Inspect the fixture input for {{agent}} and return the standing result.",
    input: "audit-input", output: "standing-result", actions: [], worktree: "none", profile,
    harness: launch === "direct" ? "pi" : "claude",
    model: launch === "direct" ? selectedModel : "claude-standing-tools-fixture",
  };
  const captures: Capture[] = [];
  const captureAdapter = (selected: "pi" | "claude"): Adapter => ({
    ...world.adapter,
    // Keep harness fake: runStage must not add pi arguments to the Node fixture.
    harness: "fake",
    buildCommand(run) {
      captures.push({ selected, run, command: piAdapter.buildCommand(run) });
      return world.adapter.buildCommand(run);
    },
  });
  const pi = captureAdapter("pi"), claude = captureAdapter("claude");
  const adapterFor = vi.fn((harness: string) => {
    if (harness === "pi") return pi;
    if (harness === "claude") return claude;
    throw new Error(`unexpected fixture harness: ${harness}`);
  });
  vi.mocked(planLaunch).mockResolvedValue({ kind: "run", harness: "pi", model: selectedModel });
  return { world, def, captures, adapterFor, async run() {
    const state = await readAgentState(world.paths, def.name);
    expect(state).not.toBeNull();
    await runStandingAgent({ ...world.deps, parameters: world.parameters, adapterFor }, def, state!);
  }, cleanup: () => rm(world.pair.root, { recursive: true, force: true }) };
}

// Match exact flags, never tool-name substrings in a prompt or another argument.
const values = (argv: string[], flag: string) => argv.flatMap((arg, i) => arg === flag ? [argv[i + 1]] : []);

describe("registered standing pi tools (spec 581)", () => {
  it("loads a non-empty repository registry, without the world's synthetic operator", () => {
    expect(definitions.length).toBeGreaterThan(0);
  });
  const cases = definitions.flatMap((registered) =>
    (["none", "backend"] as const).flatMap((profile) =>
      (["direct", "harness-change"] as const).map((launch) => ({ name: registered.name, registered, profile, launch })),
    ),
  );
  it.each(cases)("$name / profile $profile / $launch (AC-3 to AC-5)", async ({ registered, profile, launch }) => {
    const f = await fixture(registered, profile, launch);
    try {
      const source = profiles.resolveProfile(agentsDir, "backend");
      const before = structuredClone(source);
      expect(source.tools).toEqual(["Read", "Edit", "Write", "Bash", "Glob", "Grep"]);
      vi.mocked(profiles.resolveProfile).mockClear();

      await f.run();

      expect(f.def).toMatchObject({ name: registered.name, kind: "standing" });
      expect(planLaunch).toHaveBeenCalledTimes(1);
      expect(planLaunch).toHaveBeenCalledWith(
        f.world.paths,
        expect.objectContaining({
          what: `agent:${registered.name}`, stage: registered.name,
          harness: launch === "direct" ? "pi" : "claude",
          model: launch === "direct" ? selectedModel : "claude-standing-tools-fixture",
        }),
        expect.any(Object), f.world.deps.now(), expect.any(Function),
        expect.objectContaining({ reader: f.world.deps.openaiReader }),
      );
      expect(f.adapterFor).toHaveBeenCalledWith("pi");
      // An adapter lookup is not an execution: a moved run may look up Claude too.
      expect(f.captures.map((capture) => capture.selected)).toEqual(["pi"]);
      expect(f.world.adapter.ran).toEqual([registered.name]);
      const { run, command } = f.captures[0]!;
      expect(run).toMatchObject({ stage: registered.name, model: selectedModel, attempt: 1 });
      expect(run.conversation).not.toBe(true);
      expect(run.resume).toBeUndefined();
      expect(command.argv[0]).toBe("pi");
      expect(values(command.argv, "--model")).toEqual([selectedModel]);
      const tools = values(command.argv, "--tools");
      if (profile === "none") {
        expect(run.profile).toBeNull();
        expect(profiles.resolveProfile).not.toHaveBeenCalled();
        expect(tools).toEqual(["read,grep,find"]);
      } else {
        expect(profiles.resolveProfile).toHaveBeenCalledExactlyOnceWith(agentsDir, "backend");
        const resolved = vi.mocked(profiles.resolveProfile).mock.results[0]!;
        expect(resolved.type).toBe("return");
        // The real runner creates a narrowed copy, not a pre-narrowed fixture or
        // a mutation of the write-capable profile returned by the resolver.
        expect(resolved.value).toEqual(before);
        expect(run.profile).not.toBe(resolved.value);
        expect(run.profile?.tools).toEqual(["Read", "Glob", "Grep"]);
        expect(tools).toEqual(["read,find,grep"]);
      }
      expect(source).toEqual(before);
      expect(profiles.resolveProfile(agentsDir, "backend")).toEqual(before);
      const tokens = tools.flatMap((selection) => selection!.split(","));
      for (const unsafe of ["bash", "edit", "write"]) expect(tokens).not.toContain(unsafe);
      expect(await readAgentState(f.world.paths, f.def.name)).toMatchObject({ last_run: { outcome: "ok" }, summary });
    } finally { await f.cleanup(); }
  });
});
