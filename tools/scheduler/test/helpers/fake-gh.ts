import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";

interface Invocation {
  argv: string[];
  ghToken?: string;
  githubTokenPresent: boolean;
  stdin: string;
}

/** A local downstream CLI, not an authorization model. The JSON record is also its execution marker. */
export function fakeGh(output: { stdout?: string; stderr?: string; status?: number } = {}) {
  const bin = mkdtempSync(join(tmpdir(), "panelator-test-fake-gh-"));
  onTestFinished(() => rmSync(bin, { recursive: true, force: true }));
  const recordPath = join(bin, "invocation.json");
  // Embed paths/options so the runner probe needs no extra environment variables.
  writeFileSync(join(bin, "gh"), `#!${process.execPath}
const fs = require("node:fs");
const invocation = {
  argv: process.argv.slice(2),
  ghToken: process.env.GH_TOKEN,
  githubTokenPresent: Object.hasOwn(process.env, "GITHUB_TOKEN"),
  stdin: fs.readFileSync(0, "utf8"),
};
fs.writeFileSync(${JSON.stringify(recordPath)}, JSON.stringify(invocation));
const output = ${JSON.stringify(output)};
process.stdout.write(output.stdout ?? ("token=" + process.env.GH_TOKEN + "\\n"));
process.stderr.write(output.stderr ?? "");
process.exitCode = output.status ?? 0;
`, { mode: 0o755 });
  return {
    bin,
    executed: () => existsSync(recordPath),
    record: () => JSON.parse(readFileSync(recordPath, "utf8")) as Invocation,
  };
}
