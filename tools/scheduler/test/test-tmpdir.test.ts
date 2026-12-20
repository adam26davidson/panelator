import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { checkedPaths } from "../src/runner/host-space.ts";
import { statePaths } from "../src/state/paths.ts";
import setup, { HARNESS_TMP, PREFIX } from "./helpers/test-tmpdir.ts";
import { repoPair } from "./helpers/repo-pair.ts";

let outer: string;
const saved = process.env.TMPDIR;
const savedClaude = process.env.CLAUDE_CODE_TMPDIR;
beforeEach(() => { outer = mkdtempSync(join(tmpdir(), "outer-")); process.env.TMPDIR = outer; });
afterEach(() => {
  process.env.TMPDIR = saved;
  if (savedClaude === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
  else process.env.CLAUDE_CODE_TMPDIR = savedClaude;
  rmSync(outer, { recursive: true, force: true });
});

test("this run's temp files live under the run's own root", () => {
  process.env.TMPDIR = saved;
  expect(basename(tmpdir())).toMatch(new RegExp(`^${PREFIX}`));
  // One setup ran: the directory holding the root is not itself a run's root.
  expect(basename(dirname(tmpdir()))).not.toMatch(new RegExp(`^${PREFIX}`));
  process.env.CLAUDE_CODE_TMPDIR = savedClaude;
  const harness = join(tmpdir(), HARNESS_TMP);
  expect(process.env.CLAUDE_CODE_TMPDIR).toBe(harness);
  expect(statSync(harness).isDirectory()).toBe(true);
  expect(checkedPaths(statePaths("/state"), null)[0]).toBe(harness);
  console.log(`run CLAUDE_CODE_TMPDIR: ${harness}`);
});

test("a run's temp files, repo pairs included, are gone after its teardown and TMPDIR is restored", () => {
  for (const own of [join(outer, "mine"), undefined]) {
    if (own === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
    else process.env.CLAUDE_CODE_TMPDIR = own;
    const teardown = setup();
    const root = tmpdir();
    expect(dirname(root)).toBe(outer);
    expect(process.env.CLAUDE_CODE_TMPDIR).toBe(join(root, HARNESS_TMP));
    expect(statSync(join(root, HARNESS_TMP)).isDirectory()).toBe(true);
    const pair = repoPair();
    expect(existsSync(pair.repo)).toBe(true);
    teardown();
    expect(existsSync(root)).toBe(false);
    expect(process.env.TMPDIR).toBe(outer);
    expect(process.env.CLAUDE_CODE_TMPDIR).toBe(own);
  }
});

test("setup prunes the root of a run killed a day ago but not one still running", () => {
  const killed = join(outer, `${PREFIX}killed`);
  const running = join(outer, `${PREFIX}running`);
  mkdirSync(killed);
  mkdirSync(running);
  const old = new Date(Date.now() - 25 * 3600_000);
  utimesSync(killed, old, old);
  const teardown = setup();
  expect(existsSync(killed)).toBe(false);
  expect(existsSync(running)).toBe(true);
  teardown();
});
