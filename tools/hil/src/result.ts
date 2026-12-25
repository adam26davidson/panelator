import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";

export type Outcome = "pass" | "fail" | "rig" | "bricked" | "absent";
export type Kind = "pr" | "main" | "soak";
export type BoardStatus = "ok" | "bricked" | "absent";

export interface BoardFields {
  status: BoardStatus;
  firmware_sha: string | null;
  uptime_s: number | null;
  resets: number | null;
  free_heap: number | null;
  free_psram: number | null;
}

export interface TestResult {
  name: string;
  status: "pass" | "fail" | "skip";
  duration_ms: number;
  message?: string;
  /** Set on a failure the rig's link explains (spec 276 AC-6). */
  cause?: "link";
}

/** What the run's samples of the stub's connection came to (spec 276 AC-6). */
export interface LinkSummary {
  samples: number;
  bytes_sent: number;
  bytes_retrans: number;
  rtt_ms_max: number | null;
  host: "wifi" | "wired" | "unknown";
  rssi: number | null;
}

export interface HilResult {
  outcome: Outcome;
  kind: Kind;
  sha: string;
  run_id: number;
  board: BoardFields;
  tests: TestResult[];
  /** Present on a run with a relay rig. */
  link?: LinkSummary;
  /** The status line read before the flash and its reported count (spec 255 AC-3); null fields when no line arrived. */
  before?: { firmware_sha: string | null; resets: number | null };
  reason?: string;
  log: string;
}

export const LOG_LIMIT = 32 * 1024;
/** GitHub's limit on a check run's output.text and output.summary, in characters. */
export const OUTPUT_LIMIT = 65535;

export function emptyBoard(status: BoardStatus): BoardFields {
  return { status, firmware_sha: null, uptime_s: null, resets: null, free_heap: null, free_psram: null };
}

/** The most of a flash back's log a result keeps when the flash back failed (spec 262 AC-1). */
export const RESTORE_LOG_LIMIT = 8192;
const CONSOLE_PREFIX = "--- hil: console of ";
export const CUT_LINE = "--- hil: log cut ---";

/** The line that marks where the image under test's console starts in the log. */
export function consoleMarker(sha: string): string {
  return `${CONSOLE_PREFIX}${sha} ---`;
}

/** The line a successful flash back leaves in the log. */
export function restoredLine(commit: string): string {
  return `--- hil: the last-good image ${commit} was flashed back; its console is left out ---`;
}

/** The line that heads a failed flash back's kept tail. */
export function restoreFailedLine(commit: string): string {
  return `--- hil: flash back of the last-good image ${commit} ---`;
}

function isMarker(line: string): boolean {
  return line.startsWith(CONSOLE_PREFIX) && line.endsWith(" ---");
}

function bytes(s: string): number {
  return Buffer.byteLength(s, "utf8");
}

/** The tail of `text`, at most `limit` bytes of UTF-8, starting at a line boundary. */
export function tailCut(text: string, limit = LOG_LIMIT): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= limit) return text;
  let start = buf.length - Math.max(limit, 0);
  // The cut is on a line boundary when the byte before it ends a line; otherwise drop the partial line.
  if (buf[start - 1] !== 0x0a) {
    const nl = buf.indexOf(0x0a, start);
    start = nl === -1 ? buf.length : nl + 1;
  }
  return buf.subarray(start).toString("utf8");
}

const PANIC_START = ["Guru Meditation Error:", "***ERROR*** A stack overflow in task", "abort() was called at PC", "assert failed:"];
const PANIC_LINES_MAX = 40;

/**
 * The panic blocks of the whole of `lines`, a block running through its `Rebooting...` line or 40 lines, a start line inside a block
 * starting no new one (spec 438 AC-5); those that start in lines[from, to) are returned as [start, end) pairs.
 */
function panicBlocks(lines: string[], from: number, to: number): Array<[number, number]> {
  const blocks: Array<[number, number]> = [];
  for (let j = 0; j < to; ) {
    if (!PANIC_START.some((t) => lines[j]!.includes(t))) {
      j++;
      continue;
    }
    let end = j + 1;
    while (end < lines.length && end - j < PANIC_LINES_MAX && !(end - 1 > j && lines[end - 1]!.includes("Rebooting..."))) end++;
    if (j >= from) blocks.push([j, end]);
    j = end;
  }
  return blocks;
}

/** The log cut to `limit` bytes: the head of the image under test's console and the tail, or the tail alone (spec 262 AC-3). */
export function cutLog(text: string, limit = LOG_LIMIT): string {
  if (bytes(text) <= limit) return text;
  const lines = text.split(/(?<=\n)/);
  const m = lines.findIndex((l) => isMarker(l.replace(/\n$/, "")));
  if (m === -1) return tailCut(text, limit);
  const headLimit = Math.floor((limit * 3) / 8);
  let head = lines[m]!;
  let i = m + 1;
  if (!head.endsWith("\n")) head += "\n";
  while (i < lines.length && bytes(head) + bytes(lines[i]!) <= headLimit) head += lines[i++]!;
  const cut = `${CUT_LINE}\n`;
  const rest = lines.slice(i).join("");
  const tail = tailCut(rest, limit - bytes(head) - bytes(cut));
  // A panic's text in the dropped part is kept (spec 438 AC-5).
  const tailLines = tail === "" ? 0 : tail.split(/(?<=\n)/).length;
  const blocks = panicBlocks(lines, i, lines.length - tailLines);
  if (blocks.length === 0) return head + cut + tail;
  const budget = Math.floor(limit / 8);
  let kept = 0;
  let last = -1;
  const parts: string[] = [];
  scan: for (const [start, end] of blocks) {
    let part = "";
    for (let j = start; j < end; j++) {
      const size = bytes(lines[j]!);
      if (kept + size > budget) {
        if (part !== "") parts.push(part);
        break scan;
      }
      kept += size;
      part += lines[j]!;
      last = j;
    }
    parts.push(part);
  }
  if (last === -1) return head + cut + tail;
  const keptText = parts.map((part) => part + cut).join("");
  const room = limit - bytes(head) - bytes(cut) - bytes(keptText);
  return head + cut + keptText + tailCut(lines.slice(last + 1).join(""), room);
}

const schemaUrl = new URL("../../../schemas/scheduler/hil-result.json", import.meta.url);
let validator: ((data: unknown) => boolean) | undefined;
let lastErrors = "";

/** Validates against schemas/scheduler/hil-result.json; returns the error text, or null when valid. */
export function schemaErrors(result: unknown): string | null {
  if (!validator) {
    const ajv = new Ajv2020({ allErrors: true });
    const validate = ajv.compile(JSON.parse(readFileSync(schemaUrl, "utf8")) as object);
    validator = (data) => {
      const ok = validate(data) as boolean;
      lastErrors = ok ? "" : ajv.errorsText(validate.errors);
      return ok;
    };
  }
  return validator(result) ? null : lastErrors;
}

/** The harness failure of spec 106 AC-11. */
export function harnessFailure(
  sha: string, kind: Kind, runId: number, message: string, board: BoardFields = emptyBoard("ok"),
): HilResult {
  return {
    outcome: "fail", kind, sha, run_id: runId, board,
    tests: [{ name: "harness", status: "fail", duration_ms: 0, message }], reason: message, log: "",
  };
}

/** The result with its JSON at most OUTPUT_LIMIT characters (spec 258 AC-2): the log is cut further, else it becomes a harness failure. */
export function fitResult(result: HilResult): HilResult {
  if (JSON.stringify(result).length <= OUTPUT_LIMIT) return result;
  for (let limit = LOG_LIMIT; limit > 0; limit -= 1024) {
    const cut = { ...result, log: cutLog(result.log, limit) };
    if (JSON.stringify(cut).length <= OUTPUT_LIMIT) return cut;
  }
  const bare = { ...result, log: "" };
  const n = JSON.stringify(bare).length;
  if (n <= OUTPUT_LIMIT) return bare;
  const failure = harnessFailure(result.sha, result.kind, result.run_id, `the result is ${n} characters, over the check run's ${OUTPUT_LIMIT.toLocaleString("en-US")}`, result.board);
  return result.before ? { ...failure, before: result.before } : failure;
}
