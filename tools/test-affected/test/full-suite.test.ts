import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GATE_NAME } from "../src/full-suite.ts";
import { fixture, killAll, Proc, uniqueName } from "./fixtures/suite-gate/proc.ts";

const linux = process.platform === "linux";
const T = 30_000;
const standin = fixture("cli-standin.mjs");
const dirs: string[] = [];
afterEach(() => {
  killAll();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const launcher = (name: string, args: string[], env: NodeJS.ProcessEnv = {}, cwd?: string) =>
  new Proc("launch.ts", [name, standin, ...args], { cwd, env: { PANELATOR_TEST_PART: "", ...env } });
const cliInfo = (p: Proc) => JSON.parse(p.out.match(/^CLI (.*)$/m)![1]);

describe("full-suite launcher (spec 460 AC-3, AC-4, AC-5)", () => {
  it("the production gate name is panelator-whole-suite-v1 (asserted on the constant, never bound)", () => {
    expect(GATE_NAME).toBe("panelator-whole-suite-v1");
  });

  it.runIf(linux)("loads the CLI only after acquisition, though the first import resolved long before", { timeout: T }, async () => {
    const name = uniqueName();
    const a = launcher(name, [], { STANDIN: "hold" });
    await a.seen(/^CLI /m);
    const b = launcher(name, [], { STANDIN: "hold" });
    await b.seen(/waiting/, "err");
    await new Promise((r) => setTimeout(r, 300));
    expect(b.out).not.toContain("CLI ");
    a.release();
    await a.exited;
    await b.seen(/^CLI /m);
    expect(b.err).toMatch(/admitted after waiting/);
    b.release();
    await b.exited;
  });

  it.runIf(linux)("forwards arguments after run, the environment and the cwd; CI=true still takes the gate", { timeout: T }, async () => {
    const cwd = mkdtempSync(join(tmpdir(), "launch-"));
    dirs.push(cwd);
    const name = uniqueName();
    const holder = new Proc("gate-holder.ts", [name]);
    await holder.seen(/ENTERED/);
    const p = launcher(name, ["--shard=1/2", "x y", "-t", "a"], { CI: "true", MARKER: "m1", STANDIN: "exit" }, cwd);
    await p.seen(/waiting/, "err"); // CI=true did not bypass the gate
    holder.release();
    expect(await p.exited).toEqual({ code: 0, signal: null });
    const info = cliInfo(p);
    expect(info.argv).toEqual(["run", "--shard=1/2", "x y", "-t", "a"]);
    expect(info.marker).toBe("m1");
    expect(realpath(info.cwd)).toBe(realpath(cwd));
    expect(info.part).toBe("");
  });

  it.runIf(linux)("the stand-in's exit code and death by signal are the launcher's", { timeout: T }, async () => {
    const a = launcher(uniqueName(), [], { STANDIN: "exit", STANDIN_CODE: "7" });
    expect(await a.exited).toEqual({ code: 7, signal: null });
    const b = launcher(uniqueName(), [], { STANDIN: "kill" });
    expect((await b.exited).signal).toBe("SIGKILL");
  });

  it.runIf(linux)("a finished CLI is not kept alive by the gate, and a child sees no launcher", { timeout: T }, async () => {
    const p = launcher(uniqueName(), [], { STANDIN: "exit" });
    expect((await p.exited).code).toBe(0);
    const { child, ownExecArgv } = cliInfo(p);
    expect(ownExecArgv).toEqual([]);
    expect(child.execArgv).toEqual([]);
    expect(child.nodeOptions).toBeNull();
    expect(child.argv.join(" ")).not.toMatch(/full-suite|launch\.ts|cli-standin/);
  });

  it.runIf(linux)("an unset part (the variable absent) takes the gate: it waits for a holder and runs the stand-in after release", { timeout: T }, async () => {
    const name = uniqueName();
    const holder = new Proc("gate-holder.ts", [name]);
    await holder.seen(/ENTERED/);
    const p = launcher(name, [], { PANELATOR_TEST_PART: undefined, STANDIN: "exit" });
    await p.seen(/waiting/, "err");
    await new Promise((r) => setTimeout(r, 300));
    expect(p.out).not.toContain("CLI ");
    holder.release();
    await holder.exited;
    expect((await p.exited).code).toBe(0);
    expect(p.out).toContain("CLI ");
    expect(p.err).toMatch(/admitted after waiting/);
  });

  it.runIf(linux)("a nonempty part skips the gate and keeps the variable", { timeout: T }, async () => {
    const name = uniqueName();
    const holder = new Proc("gate-holder.ts", [name]);
    await holder.seen(/ENTERED/);
    const p = launcher(name, [], { PANELATOR_TEST_PART: "rest", STANDIN: "exit" });
    expect((await p.exited).code).toBe(0);
    expect(cliInfo(p).part).toBe("rest");
    expect(p.err).not.toContain("waiting");
  });

  it("on a non-Linux platform it prints the notice and runs the stand-in ungated", { timeout: T }, async () => {
    const name = uniqueName();
    const p = launcher(name, [], { FAKE_PLATFORM: "darwin", STANDIN: "exit" });
    expect((await p.exited).code).toBe(0);
    expect(p.err).toMatch(/not applied/);
    expect(p.out).toContain("CLI ");
  });
});

import { realpathSync } from "node:fs";
const realpath = (p: string) => realpathSync(p);
