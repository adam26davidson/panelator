import { exec } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type ScriptError, scriptFailureMessage } from "./helpers/script-failure.ts";

// The root Vitest config includes only tools/ and web/, so `pnpm test` would never reach console/. These tests run the console
// package's own scripts (spec 051 sections 3 and 6: the API handlers, the screens, the viewports) and fail with a message that
// gives how the script ended, the failed tests and the end of each stream (spec 468). The `test` script may also write no jsdom
// `Not implemented:` line: the console's test harness has to replace the browser function it names (spec 468, spec 051).
// This file runs in the project `tests`, beside the scheduler's test files, in a whole run and in CI's part `rest`. That is decided
// (spec 481) on a measurement: the three scripts together use about one core for about a minute, the load of one more test file.
// A console script that starts a build or a test run which takes every core (a cargo build, a Storybook build, a Playwright run
// with several workers) is the reason to move this file to a group of its own, as spec 278 did for the web checks.
const root = join(import.meta.dirname, "..", "..", "..");

interface Ran {
  err: ScriptError | null;
  stdout: string;
  stderr: string;
}

function run(script: string): Promise<Ran> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("VITEST") && k !== "NODE_ENV"));
  return new Promise((resolve) => {
    exec(`pnpm -F @panelator/console ${script}`, { cwd: root, env, maxBuffer: 32 * 2 ** 20, timeout: 280_000 }, (err, stdout, stderr) => {
      resolve({ err, stdout, stderr });
    });
  });
}

describe("the console package (spec 051)", () => {
  for (const script of ["test", "typecheck", "lint"]) {
    it(`passes its ${script} script`, async () => {
      const r = await run(script);
      if (r.err) {
        expect.fail(scriptFailureMessage(`pnpm -F @panelator/console ${script}`, r.err, r.stdout, r.stderr));
      }
      if (script === "test") {
        const lines = r.stderr.split("\n");
        const hits = lines.flatMap((l, i) => (l.includes("Not implemented:") ? [i] : []));
        expect(
          hits.length,
          `${hits.length} lines of the test script's standard error hold "Not implemented:"; the first, with the line before it:\n` +
            `${hits.length > 0 ? `${lines[hits[0] - 1] ?? ""}\n${lines[hits[0]]}` : ""}\n` +
            "jsdom lacks the browser function the line names, and the console's test harness (console/test/harness.tsx) has to replace it.",
        ).toBe(0);
      }
    }, 300_000);
  }
});
