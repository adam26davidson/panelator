import { createHash } from "node:crypto";
import type { Frame } from "../src/png.ts";

/** The dump lines the firmware prints for a frame (spec 246 AC-3). */
export function dumpLines(frame: Frame, over: { id?: number; setup?: string; unix_ms?: number; offset_s?: number; drop?: number; sha?: string } = {}): string[] {
  const bytes = Buffer.from(frame.data);
  const parts = Math.ceil(bytes.length / 144);
  const id = over.id ?? 1;
  const sha = over.sha ?? createHash("sha256").update(bytes).digest("hex");
  const lines = [`panelator frame-dump id=${id} width=${frame.width} height=${frame.height} unix_ms=${over.unix_ms ?? 0} offset_s=${over.offset_s ?? 0} setup=${over.setup ?? "none"} sha256=${sha} parts=${parts}`];
  for (let i = 1; i <= parts; i++) if (i !== over.drop) lines.push(`panelator frame-dump id=${id} part=${i} data=${bytes.subarray((i - 1) * 144, i * 144).toString("base64")}`);
  return lines;
}

