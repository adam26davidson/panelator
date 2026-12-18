// Test-only USB frame protocol and publication withholding (spec 280 AC-4).
import { createHash } from "node:crypto";
import type { Board } from "./board.ts";
import { lineIndex } from "./suite/find.ts";

export interface Frame { width: number; height: number; data: Uint8Array }
export const DUMP_REQUEST = "panelator dump-frame";
export const DUMP_HEADER = /^panelator frame-dump id=(\d+) width=(\d+) height=(\d+) unix_ms=(-?\d+) offset_s=(-?\d+) setup=(none|portal|code|claimed|reset) sha256=([0-9a-f]{64}) parts=(\d+)$/;
const DUMP_PART = /^panelator frame-dump id=(\d+) part=(\d+) data=([A-Za-z0-9+/]*={0,2})$/;
export interface DumpHeader {
  id: number; width: number; height: number; unix_ms: number; offset_s: number;
  setup: "none" | "portal" | "code" | "claimed" | "reset"; sha256: string; parts: number;
}
export interface Dump { header: DumpHeader; frame: Frame }
export class DumpError extends Error {}

/** Even unsolicited or malformed dump lines may hold a secret. */
export const withheldLine = (line: string): string => {
  if (!line.includes("panelator frame-dump")) return line;
  const id = /panelator frame-dump id=(\d+)\b/.exec(line)?.[1];
  return `panelator frame-dump id=${id ?? "?"} (withheld)`;
};
export const repeatsWithheld = (line: string, before: string | undefined): boolean => line === before && line.endsWith(" (withheld)");
export const withhold = (text: string): string => text.split("\n").map(withheldLine).filter((l, i, all) => !repeatsWithheld(l, all[i - 1])).join("\n");

export function parseHeader(line: string): DumpHeader | null {
  const m = DUMP_HEADER.exec(line);
  if (!m) return null;
  const h: DumpHeader = {
    id: Number(m[1]), width: Number(m[2]), height: Number(m[3]), unix_ms: Number(m[4]), offset_s: Number(m[5]),
    setup: m[6] as DumpHeader["setup"], sha256: m[7]!, parts: Number(m[8]),
  };
  const bytes = h.width * h.height * 3;
  if (![h.id, h.width, h.height, h.unix_ms, h.offset_s, h.parts, bytes].every(Number.isSafeInteger) ||
    h.id < 1 || h.width < 1 || h.height < 1 || bytes > 8 * 1024 * 1024 || h.parts < 1 || h.parts > Math.ceil(bytes / 3)) return null;
  return h;
}
export const dumpState = (line: string): "busy" | "no-memory" | null => (/^panelator frame-dump state=(busy|no-memory)$/.exec(line)?.[1] as "busy" | "no-memory" | undefined) ?? null;

export function assembleDump(header: DumpHeader, lines: readonly string[]): Dump {
  const parts = new Map<number, string>();
  for (const line of lines) {
    if (!line.startsWith(`panelator frame-dump id=${header.id} `)) continue;
    const m = DUMP_PART.exec(line);
    if (!m) throw new DumpError("the frame dump has a malformed part");
    const index = Number(m[2]);
    const data = m[3]!;
    if (index < 1 || index > header.parts || parts.has(index) || data.length > 192 || data.length % 4 !== 0 || Buffer.from(data, "base64").toString("base64") !== data) {
      throw new DumpError("the frame dump has an invalid or duplicate part");
    }
    parts.set(index, data);
  }
  const chunks: Buffer[] = [];
  for (let i = 1; i <= header.parts; i++) {
    const data = parts.get(i);
    if (data === undefined) throw new DumpError(`the frame dump ${header.id} is missing part ${i} of ${header.parts}`);
    chunks.push(Buffer.from(data, "base64"));
  }
  const bytes = Buffer.concat(chunks);
  const expected = header.width * header.height * 3;
  if (bytes.length !== expected) throw new DumpError(`the frame dump ${header.id} holds ${bytes.length} bytes, not ${expected}`);
  if (createHash("sha256").update(bytes).digest("hex") !== header.sha256) throw new DumpError(`the frame dump ${header.id} does not match its sha256`);
  return { header, frame: { width: header.width, height: header.height, data: new Uint8Array(bytes) } };
}

export async function readFrame(board: Board, seconds: number): Promise<Dump> {
  if (!board.writeLine) throw new DumpError("the run cannot write a line to the board");
  await board.drain();
  const from = board.lines().length;
  const deadline = board.now() + seconds * 1000;
  await board.writeLine(DUMP_REQUEST);
  const at = await lineIndex(board, /^panelator frame-dump /, from, deadline);
  if (at < 0) throw new DumpError(`no frame dump within ${seconds} s`);
  const first = board.lines()[at]!;
  const state = dumpState(first);
  if (state !== null) throw new DumpError(`the board answered the dump request with state=${state}`);
  const header = parseHeader(first);
  if (header === null) throw new DumpError("the frame dump's header is malformed");
  await lineIndex(board, new RegExp(`^panelator frame-dump id=${header.id} part=${header.parts} `), at + 1, deadline);
  return assembleDump(header, board.lines().slice(at + 1));
}
