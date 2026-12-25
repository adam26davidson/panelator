import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { acquireGate, GATE_NAME } from "./suite-gate.ts";

/**
 * `pnpm test` (spec 460 AC-3, AC-4): admits one whole suite per Linux host, then runs vitest's own CLI in this same
 * process, so the gate's socket lives exactly as long as the suite. Nothing of vitest is imported before admission.
 */

export { GATE_NAME };

export interface LaunchOptions {
  platform?: string;
  env?: NodeJS.ProcessEnv;
  /** A test-only gate name. */
  gateName?: string;
  /** A test-only CLI entry; production resolves the installed vitest. */
  cliEntry?: string;
  args?: string[];
  write?: (line: string) => void;
}

export function resolveVitestCli(): string {
  const pkg = createRequire(import.meta.url).resolve("vitest/package.json");
  const bin = (JSON.parse(readFileSync(pkg, "utf8")) as { bin: string | Record<string, string> }).bin;
  return join(dirname(pkg), typeof bin === "string" ? bin : bin.vitest);
}

/** Returns an exit code when the run must not start, otherwise undefined once the CLI has been loaded. */
export async function launch(o: LaunchOptions = {}): Promise<number | undefined> {
  const platform = o.platform ?? process.platform;
  const env = o.env ?? process.env;
  const write = o.write ?? ((line: string) => void process.stderr.write(`${line}\n`));
  if ((env.PANELATOR_TEST_PART ?? "") !== "") {
    // CI's separate parts and shards run beside each other on separate machines: no gate.
  } else if (platform !== "linux") {
    write("whole-suite gate: not applied, it is a Linux-host mechanism");
  } else {
    const r = await acquireGate({ name: o.gateName, write });
    if (r.status === "cancelled") return r.signal === "SIGINT" ? 130 : 143;
    if (r.status === "error") return 1;
  }
  const entry = o.cliEntry ?? resolveVitestCli();
  process.argv = [process.execPath, entry, "run", ...(o.args ?? process.argv.slice(2))];
  await import(pathToFileURL(entry).href);
  return undefined;
}

if (import.meta.main) {
  const code = await launch();
  if (code !== undefined) process.exit(code);
}
