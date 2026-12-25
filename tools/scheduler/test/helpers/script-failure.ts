// The message of a failed package script (spec 468 AC-2): how it ended, the failed tests, the end of each stream.
export const FAILED_MAX = 10;
export const STDERR_TAIL = 25;
export const STDOUT_TAIL = 15;
export const LINE_MAX = 160;
export const REASON_MAX = 200;

export interface ScriptError {
  code?: unknown;
  signal?: unknown;
  killed?: unknown;
  message?: string;
}

const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const FAILED = /^\s*FAIL\s/;

function linesOf(text: string): string[] {
  return text
    .replace(ESCAPES, "")
    .split("\n")
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l.trim().length > 0);
}

function ending(command: string, err: ScriptError): string {
  if (typeof err.code === "number") return `${command}: exit status ${err.code}`;
  if (err.signal && err.killed === true) {
    return `${command}: stopped by the helper with ${String(err.signal)} (its limits are 280 s and 32 MiB for each stream)`;
  }
  if (err.signal) return `${command}: ended by ${String(err.signal)}`;
  return `${command}: ${(err.message ?? "").split("\n")[0].slice(0, REASON_MAX)}`;
}

function tail(name: string, lines: string[], max: number): string[] {
  if (lines.length === 0) return [`--- ${name}, empty ---`];
  const shown = lines.slice(-max).map((l) => l.slice(0, LINE_MAX));
  const heading = lines.length > max ? `--- ${name}, last ${max} of ${lines.length} lines ---` : `--- ${name}, ${lines.length} lines ---`;
  return [heading, ...shown];
}

export function scriptFailureMessage(command: string, err: ScriptError, stdout: string, stderr: string): string {
  const errLines = linesOf(stderr);
  const outLines = linesOf(stdout);
  const failed: string[] = [];
  for (const lines of [errLines, outLines]) {
    lines.forEach((l, i) => {
      if (!FAILED.test(l)) return;
      let entry = l.trim().slice(0, LINE_MAX);
      const next = lines[i + 1];
      if (next !== undefined && !FAILED.test(next)) entry += `\n  ${next.trim().slice(0, LINE_MAX)}`;
      failed.push(entry);
    });
  }
  const out: string[] = [ending(command, err)];
  if (failed.length > 0) {
    out.push(failed.length <= FAILED_MAX ? `--- failed: ${failed.length} ---` : `--- failed: first ${FAILED_MAX} of ${failed.length} ---`);
    out.push(...failed.slice(0, FAILED_MAX));
  }
  out.push(...tail("stderr", errLines, STDERR_TAIL), ...tail("stdout", outLines, STDOUT_TAIL));
  return out.join("\n");
}
