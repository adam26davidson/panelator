// The board's frames are the golden frames (spec 128 AC-16): the hashes of the checkout under test.
import { readFileSync } from "node:fs";
import { CONFORMANCE_PATTERN, FRAME_PATTERN, parseConformance, parseFrame, parseRuntime, RUNTIME_PATTERN } from "../lines.ts";
import { lineIndex, seenAt } from "./find.ts";
import type { HilTest } from "./index.ts";

const GOLDEN = new URL("../../../../sdk/conformance/golden/", import.meta.url);

/** "scene tick" to hash, for the scenes given. */
export function goldenHashes(scenes: string[], root: URL = GOLDEN): Map<string, string> {
  const hashes = new Map<string, string>();
  for (const scene of scenes) {
    const file = JSON.parse(readFileSync(new URL(`${scene}/frames.json`, root), "utf8")) as { frames: { tick: number; sha256: string }[] };
    for (const f of file.frames) hashes.set(`scene=${scene} tick=${f.tick}`, f.sha256);
  }
  return hashes;
}

export const goldenFrames: HilTest = {
  name: "golden-frames",
  async run(board) {
    const { expected, timeouts_s } = board.config;
    const runtimeAt = seenAt(board, RUNTIME_PATTERN);
    const runtime = runtimeAt < 0 ? null : parseRuntime(board.lines()[runtimeAt]!);
    if (!runtime || "error" in runtime) return { status: "skip", message: "no runtime line was seen" };
    const at = await lineIndex(board, CONFORMANCE_PATTERN, runtimeAt + 1, board.arrivedAt(runtimeAt) + timeouts_s.conformance * 1000);
    if (at < 0) return { status: "fail", message: `no conformance line within ${timeouts_s.conformance} s of the runtime line` };
    const line = board.lines()[at]!;
    const conformance = parseConformance(line);
    if (!conformance) return { status: "fail", message: `unparsable conformance line: ${line}` };

    const wrong: string[] = [];
    if (conformance.errors !== 0) wrong.push(`errors ${conformance.errors}: ${line}`);
    const golden = goldenHashes(expected.runtime.scenes);
    const printed = new Set<string>();
    for (const text of board.lines().slice(runtimeAt + 1, at).filter((l) => FRAME_PATTERN.test(l))) {
      const frame = parseFrame(text);
      if (!frame) {
        wrong.push(`unparsable frame line: ${text}`);
        continue;
      }
      const key = `scene=${frame.scene} tick=${frame.tick}`;
      const want = golden.get(key);
      if (want === undefined) wrong.push(`extra frame ${key}: ${frame.sha256}, no golden hash`);
      else if (printed.has(key)) wrong.push(`extra frame ${key}: ${frame.sha256}, golden ${want}, printed twice`);
      else if (frame.sha256 !== want) wrong.push(`different frame ${key}: ${frame.sha256}, golden ${want}`);
      printed.add(key);
    }
    for (const [key, want] of golden) {
      if (!printed.has(key)) wrong.push(`missing frame ${key}: none printed, golden ${want}`);
    }
    return wrong.length ? { status: "fail", message: wrong.join("; ") } : { status: "pass", message: line };
  },
};
