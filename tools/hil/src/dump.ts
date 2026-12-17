// The frame dump of a test image (spec 280, AC-4 b): the request, the reassembly and the check of a dump, and the
// withholding of its lines from everything published.
import { createHash } from "node:crypto";

/** A frame: RGB, rows top to bottom. */
export interface Frame {
  width: number;
  height: number;
  data: Uint8Array;
}

export const DUMP_REQUEST = "panelator dump-frame";
export const DUMP_HEADER = /^panelator frame-dump id=(\d+) width=(\d+) height=(\d+) unix_ms=(-?\d+) offset_s=(-?\d+) setup=(none|portal|code|claimed|reset) sha256=([0-9a-f]{64}) parts=(\d+)$/;
const DUMP_PART = /^panelator frame-dump id=(\d+) part=(\d+) data=([A-Za-z0-9+/=]*)$/;
const DUMP_STATE = /^panelator frame-dump state=(busy|no-memory)$/;
const DUMP_ANY = /^panelator frame-dump id=(\d+)/;

export interface DumpHeader {
  id: number;
  width: number;
  height: number;
  unix_ms: number;
  offset_s: number;
  setup: "none" | "portal" | "code" | "claimed" | "reset";
  sha256: string;
  parts: number;
}

export interface Dump {
  header: DumpHeader;
  frame: Frame;
}

export class DumpError extends Error {}

/** A dump line (header or part) as it appears in a published text. */
export const withheldLine = (line: string): string => {
  const m = DUMP_ANY.exec(line);
  return m ? `panelator frame-dump id=${m[1]} (withheld)` : line;
};

/** Whether `line` only repeats the withheld line before it: a dump's run of lines is published as one. */
export const repeatsWithheld = (line: string, before: string | undefined): boolean => line === before && line.endsWith(" (withheld)");

/** `text` with every dump line withheld, each dump's run of lines as one. */
export const withhold = (text: string): string =>
  text
    .split("\n")
    .map(withheldLine)
    .filter((l, i, all) => !repeatsWithheld(l, all[i - 1]))
    .join("\n");

export function parseHeader(line: string): DumpHeader | null {
  const m = DUMP_HEADER.exec(line);
  if (!m) return null;
  return {
    id: Number(m[1]), width: Number(m[2]), height: Number(m[3]), unix_ms: Number(m[4]), offset_s: Number(m[5]),
    setup: m[6] as DumpHeader["setup"], sha256: m[7]!, parts: Number(m[8]),
  };
}

export const isHeaderLine = (line: string): boolean => /^panelator frame-dump id=\d+ width=/.test(line);
export const dumpState = (line: string): "busy" | "no-memory" | null => (DUMP_STATE.exec(line)?.[1] as "busy" | "no-memory" | undefined) ?? null;

/** The dump the header and its parts hold, which `lines` has in order or not; errors name what is wrong. */
export function assembleDump(header: DumpHeader, lines: readonly string[]): Dump {
  const parts = new Map<number, string>();
  for (const line of lines) {
    const m = DUMP_PART.exec(line);
    if (m && Number(m[1]) === header.id) parts.set(Number(m[2]), m[3]!);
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
