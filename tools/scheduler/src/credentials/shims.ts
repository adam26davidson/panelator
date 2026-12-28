import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CredentialEntry } from "./catalogue.ts";

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Spec 099 AC-2: one executable shim per wrapped entry in `<runDir>/bin/`; each runs `bin/cred-exec.ts`, which alone reads the secret. Returns the shim directory, or null when no entry has a wrapper. */
export async function writeShims(runDir: string, entries: CredentialEntry[], opts: { configPath: string; binDir: string; cataloguePath?: string }): Promise<string | null> {
  const wrapped = entries.filter((e) => e.wrapper !== "none");
  if (!wrapped.length) return null;
  const dir = join(runDir, "bin");
  await mkdir(dir, { recursive: true });
  for (const e of wrapped) {
    const w = e.wrapper as { command: string; env: string };
    if (!/^[a-z][a-z0-9._-]*$/.test(w.command)) throw new Error(`${e.name}: wrapper command ${w.command} is not a bare command name`);
    const file = join(dir, w.command);
    await writeFile(file, `#!/bin/sh\nPANELATOR_SHIM_DIR="$(cd "$(dirname "$0")" && pwd)"\nexport PANELATOR_SHIM_DIR\nexec ${sq(join(opts.binDir, "cred-exec.ts"))} --config ${sq(opts.configPath)} ${opts.cataloguePath ? `--catalogue ${sq(opts.cataloguePath)} ` : ""}${sq(e.name)} -- ${sq(w.command)} "$@"\n`);
    await chmod(file, 0o755);
  }
  return dir;
}

export interface ShimOptions { configPath: string; binDir: string; cataloguePath?: string; runDir: string }

/** Spec 099 AC-13: run `argv` (the first word is the wrapper's command) through the entry's shim. Output is returned for a failure reason only. */
export async function runThroughShim(entry: CredentialEntry, argv: string[], opts: ShimOptions & { timeoutMs?: number; redact?: (output: string) => string }): Promise<{ code: number | null; output: string; timedOut: boolean }> {
  const { spawn } = await import("node:child_process");
  const dir = await writeShims(opts.runDir, [entry], opts);
  const env = { ...process.env, PATH: `${dir ? dir + ":" : ""}${process.env.PATH ?? ""}` };
  return new Promise((resolve) => {
    // Its own process group: the shim execs cred-exec, whose child holds the pipes too, so the timeout has to kill them all.
    const child = spawn(argv[0]!, argv.slice(1), { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const tail = (text: string) => (opts.redact ? opts.redact(text) : text).trim().slice(-500);
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    let settled = false;
    const finish = (code: number | null, text: string, timedOut = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, output: tail(text), timedOut });
    };
    const timer = setTimeout(() => {
      // pid is undefined after a failed spawn, which "error" reports; ESRCH means the group has already gone.
      if (child.pid !== undefined) try { process.kill(-child.pid, "SIGKILL"); } catch {}
      // Do not wait for "close": a process that left the group could hold the pipes open.
      child.stdout.destroy();
      child.stderr.destroy();
      finish(null, output, true);
    }, opts.timeoutMs ?? 600_000);
    child.on("error", (e) => finish(null, e.message));
    child.on("close", (code) => finish(code, output));
  });
}
