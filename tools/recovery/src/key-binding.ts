// The key interface (spec 447 AC-6): the types by which later recovery code runs a keyed tool without holding the key.
// This file runs no process and reads no key. Its only implementation is test-only, under the package's tests.

/** The two keys of a `wrapper` object in the credential catalogue: the bare command and the variable that carries the key. */
export interface KeyBinding { command: string; env: string }

/** What a keyed child gave: `code` is its exit status, or `null` when it gave none. */
export interface KeyedResult { code: number | null; stdout: string; stderr: string }

/** What a caller may set for a run: nothing that is a key or an environment. */
export interface KeyedRunOptions { cwd?: string }

/**
 * Runs a keyed tool. The contract:
 * - the runner runs the binding's command by its bare name;
 * - the key reaches the child only as the environment variable the binding names;
 * - the caller never passes, receives or holds the key, and no argument carries it;
 * - when the key cannot be supplied the command is not run and the result is the wrapper's own failure: status 1 with
 *   a standard error whose first line begins `cred-exec: `;
 * - the two output streams of a keyed child are private to the caller and go into no error message, log or published text.
 * A later live runner is a plain spawn of the bare command with the scheduler's shim directory first on the path, and a
 * catalogue entry whose `wrapper` is the binding: tools/scheduler/bin/cred-exec.ts then supplies the key as above.
 */
export interface KeyedRunner {
  run(args: string[], options?: KeyedRunOptions): KeyedResult;
}

export type KeyedOutcome = "ok" | "key-unavailable" | "no-exit" | "failed";

/** A problem word (never the value) unless the binding is one the credential catalogue's loader accepts. */
export function checkBinding(binding: KeyBinding): "command" | "env" | null {
  if (typeof binding?.command !== "string" || !/^[a-z][a-z0-9._-]*$/.test(binding.command)) return "command";
  if (typeof binding.env !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(binding.env)) return "env";
  return null;
}

export function keyedOutcome(result: KeyedResult): KeyedOutcome {
  if (result.code === 1 && result.stderr.startsWith("cred-exec: ")) return "key-unavailable";
  if (result.code === 0) return "ok";
  if (result.code === null) return "no-exit";
  return "failed";
}

/** All of a result that later code may log or publish: the outcome and, for `failed`, the status number. */
export function describeKeyed(result: KeyedResult): string {
  const o = keyedOutcome(result);
  return o === "failed" ? `failed: status ${result.code}` : o;
}
