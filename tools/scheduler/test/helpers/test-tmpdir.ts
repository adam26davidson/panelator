import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PREFIX = "panelator-test-";
/** The run's harness temp directory, directly in the root; not a fixture, so it does not start with PREFIX. */
export const HARNESS_TMP = "harness-tmp";
const STALE_MS = 24 * 3600_000;

/**
 * Vitest global setup: points TMPDIR at a root of this run's own, removed at teardown, so no test
 * has to clean up after itself and a run cannot fill /tmp with its fixtures. A run that was killed
 * never reaches teardown, so each run also removes roots a day old.
 *
 * It also gives the run a harness temp directory (`HARNESS_TMP`, inside the root) and sets
 * CLAUDE_CODE_TMPDIR to it. That is the checked temp directory (see checkedPaths in
 * src/runner/host-space.ts) of every scheduler a test builds, so a tick's sweep never reads the root
 * that holds the tests' fixtures, whatever its clock says. A test that wants the sweep to find
 * something makes a directory of its own and sets CLAUDE_CODE_TMPDIR to it for the test.
 */
export default function setup(): () => void {
  const parent = tmpdir();
  for (const name of readdirSync(parent)) {
    if (!name.startsWith(PREFIX)) continue;
    const path = join(parent, name);
    if (Date.now() - statSync(path).mtimeMs > STALE_MS) rmSync(path, { recursive: true, force: true });
  }
  const before = process.env.TMPDIR;
  const root = mkdtempSync(join(parent, PREFIX));
  process.env.TMPDIR = root;
  const beforeClaude = process.env.CLAUDE_CODE_TMPDIR;
  const harness = join(root, HARNESS_TMP);
  mkdirSync(harness);
  process.env.CLAUDE_CODE_TMPDIR = harness;
  // Every scheduler constructed by a test (including real bin subprocesses) must
  // fail open without touching the host's Codex login or network.
  const beforePath = process.env.PATH;
  const bin = join(root, 'read-only-provider-bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${beforePath ?? ''}`;
  return () => {
    if (beforePath === undefined) delete process.env.PATH;
    else process.env.PATH = beforePath;
    if (beforeClaude === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
    else process.env.CLAUDE_CODE_TMPDIR = beforeClaude;
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(root, { recursive: true, force: true });
  };
}
