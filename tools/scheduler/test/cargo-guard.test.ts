import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cargoTargetRefusal } from "../src/runner/cargo-guard.ts";
import { stageEnv } from "../src/runner/credentials.ts";
import { runStage, type RunnerContext, type StageRequest } from "../src/runner/run.ts";
import { fakeAdapter } from "../src/adapters/fake.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import type { StageDefinition } from "../src/types.ts";

const BIN = join(import.meta.dirname, "..", "bin");
const NODE_DIR = dirname(process.execPath);
let root: string;
let wt: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "panelator-test-cargo-guard-")));
  wt = join(root, "wt");
  mkdirSync(join(wt, "backend"), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const E = (extra: Record<string, string> = {}) => ({ PANELATOR_WORKTREE: wt, PANELATOR_ACTOR: "implement", PANELATOR_RUN_ID: "r-1", ...extra });

describe("cargoTargetRefusal (spec 511 AC-1)", () => {
  it("judges nothing without PANELATOR_WORKTREE", () => {
    expect(cargoTargetRefusal(["build"], { CARGO_TARGET_DIR: "/elsewhere/t" }, wt)).toBeNull();
    expect(cargoTargetRefusal(["build"], { PANELATOR_WORKTREE: "", CARGO_TARGET_DIR: "/elsewhere/t" }, wt)).toBeNull();
  });
  it("refuses each variable outside the worktree", () => {
    for (const name of ["CARGO_TARGET_DIR", "CARGO_BUILD_TARGET_DIR", "CARGO_BUILD_BUILD_DIR"]) {
      const m = cargoTargetRefusal(["build"], E({ [name]: "/elsewhere/t" }), wt)!;
      expect(m.startsWith(`panelator cargo guard: ${name} names `)).toBe(true);
      expect(m).toContain(wt);
      expect(m).toContain("stage implement");
      expect(m).toContain("run r-1");
    }
  });
  it("refuses command-line forms", () => {
    for (const argv of [["build", "--target-dir", "/elsewhere/t"], ["build", "--target-dir=/elsewhere/t"], ["build", "--config", 'build.target-dir="/elsewhere/t"'], ["build", "--config=build.build-dir = '/elsewhere/t'"]]) {
      expect(cargoTargetRefusal(argv, E(), wt)).toContain("/elsewhere/t");
    }
  });
  it("resolves relative paths against cwd", () => {
    expect(cargoTargetRefusal(["build", "--target-dir", "../t"], E(), wt)).not.toBeNull();
    expect(cargoTargetRefusal(["build", "--target-dir", "../t"], E(), join(wt, "backend"))).toBeNull();
  });
  it("accepts paths in the worktree, existing or not", () => {
    expect(cargoTargetRefusal(["build"], E({ CARGO_TARGET_DIR: join(wt, "target") }), wt)).toBeNull();
    expect(cargoTargetRefusal(["build"], E({ CARGO_TARGET_DIR: join(wt, "a", "b") }), wt)).toBeNull();
    expect(cargoTargetRefusal(["build", "--target-dir", "target"], E(), wt)).toBeNull();
    expect(cargoTargetRefusal(["build", "--target-dir", join(wt, "backend", "target")], E(), wt)).toBeNull();
  });
  it("refuses a sibling sharing the worktree's prefix", () => {
    expect(cargoTargetRefusal(["build"], E({ CARGO_TARGET_DIR: wt + "-2/t" }), wt)).not.toBeNull();
  });
  it("ignores arguments after --", () => {
    expect(cargoTargetRefusal(["run", "--", "--target-dir", "/elsewhere/t"], E(), wt)).toBeNull();
  });
  it("accepts a symbolic-link worktree", () => {
    const link = join(root, "link");
    symlinkSync(wt, link);
    expect(cargoTargetRefusal(["build", "--target-dir", "target"], E({ PANELATOR_WORKTREE: link }), wt)).toBeNull();
  });
  it("ignores empty values, names the first refusal, writes - for missing actor and run", () => {
    expect(cargoTargetRefusal(["build"], E({ CARGO_TARGET_DIR: "" }), wt)).toBeNull();
    const m = cargoTargetRefusal(["build", "--target-dir", "/b"], { PANELATOR_WORKTREE: wt, CARGO_TARGET_DIR: "/a" }, wt)!;
    expect(m).toContain("CARGO_TARGET_DIR names /a");
    expect(m).toContain("(stage -, run -)");
  });
  it("accepts the relay build's in-worktree target", () => {
    expect(cargoTargetRefusal(["build", "--target-dir", join(wt, "backend", "target")], E(), join(wt, "backend"))).toBeNull();
  });
});

describe("the cargo shim (spec 511 AC-2, AC-5)", () => {
  let fakeDir: string;
  const run = (args: string[], env: Record<string, string>, path?: string) =>
    spawnSync(join(BIN, "cargo"), args, { cwd: wt, encoding: "utf8", env: { PATH: path ?? `${BIN}:${fakeDir}:${NODE_DIR}:/usr/bin:/bin`, ...env } });
  beforeEach(() => {
    fakeDir = join(root, "fake");
    mkdirSync(fakeDir);
    writeFileSync(join(fakeDir, "cargo"), '#!/bin/sh\necho "fake cargo $*"\nexit "${FAKE_STATUS:-0}"\n');
    chmodSync(join(fakeDir, "cargo"), 0o755);
  });
  it("forwards without PANELATOR_WORKTREE", () => {
    const r = run(["build", "--target-dir", "/elsewhere/t"], {});
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("fake cargo build --target-dir /elsewhere/t\n");
  });
  it("refuses an argument outside the worktree with 101", () => {
    const r = run(["build", "--target-dir", "/elsewhere/t"], E());
    expect(r.status).toBe(101);
    expect(r.stdout).toBe("");
    expect(r.stderr.trim()).toBe(cargoTargetRefusal(["build", "--target-dir", "/elsewhere/t"], E(), wt));
  });
  it("refuses the environment", () => {
    const r = run(["build"], E({ CARGO_TARGET_DIR: "/elsewhere/t" }));
    expect(r.status).toBe(101);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("CARGO_TARGET_DIR");
  });
  it("runs the real cargo for a build in the worktree and returns its status", () => {
    const r = run(["build", "--target-dir", "target"], E({ FAKE_STATUS: "3" }));
    expect(r.status).toBe(3);
    expect(r.stdout).toBe("fake cargo build --target-dir target\n");
  });
  it("does not call itself with its directory twice on PATH", () => {
    const r = run(["build"], E(), `${BIN}:${BIN}/:${fakeDir}:${NODE_DIR}:/usr/bin:/bin`);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("fake cargo build\n");
  });
});

describe("a stage's cargo is the guard (spec 511 AC-4)", () => {
  it("resolves to bin/cargo", () => {
    const env = stageEnv(BIN, root);
    const r = spawnSync("sh", ["-c", "command -v cargo"], { encoding: "utf8", env: { PATH: env.PATH } });
    expect(r.stdout.trim()).toBe(join(BIN, "cargo"));
  });
});

describe("runStage sets PANELATOR_WORKTREE (spec 511 AC-3)", () => {
  for (const kind of ["agent", "standing"] as const) {
    it(`for a ${kind} stage`, async () => {
      const paths = statePaths(join(root, "state"));
      await ensureStateDirs(paths);
      const out = join(root, "wt-out.txt");
      const script = join(root, "child.mjs");
      writeFileSync(script, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(out)}, process.env.PANELATOR_WORKTREE ?? "");\n`);
      const adapter = fakeAdapter({ events: [], scriptPath: script });
      const build = adapter.buildCommand.bind(adapter);
      adapter.buildCommand = (r) => ({ ...build(r), argv: [process.execPath, script], env: { PANELATOR_WORKTREE: "/conflict" } });
      const def = {
        name: "plan", kind, harness: "claude", model: "claude-fable-5-2", tier: "strong",
        bounds: { timeout_min: 1, max_turns: 10, max_cost_usd: 1 }, permission: "no-prompt", worktree: "issue", profile: "none",
        input: "stage-input", output: "plan-result", prompt: "Do the thing",
      } as unknown as StageDefinition;
      const ctx: RunnerContext = { paths, adapter, systemdScope: false, binDir: BIN, now: () => new Date("2026-10-12T00:00:00Z"), sessionId: () => "s" };
      const req: StageRequest = { def, input: { issue: { number: 7, title: "t", body: "b" }, spec: "# s", result_path: "", profile_instructions: "", mention_accounts: "`@m`" }, issue: 7, attempt: 1, worktree: wt, profile: null };
      await runStage(ctx, req).catch(() => undefined);
      expect(readFileSync(out, "utf8")).toBe(wt);
    });
  }
});
