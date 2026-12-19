// The reference host's frame of a scene (spec 309 AC-9): `panelator-test-host run`, by argument array, and its tick 0.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Frame } from "./frame.ts";
import { decodePng } from "./png.ts";
import type { Run } from "./portal.ts";
import type { Scene } from "./screen-scene.ts";

export async function hostFrame(run: Run, testHost: string, modules: string, scene: Scene): Promise<Frame> {
  const dir = mkdtempSync(join(tmpdir(), "hil-host-"));
  try {
    const file = join(dir, "scene.json");
    const out = join(dir, "out");
    writeFileSync(file, JSON.stringify(scene));
    const r = await run(testHost, ["run", file, "--modules", modules, "--out", out], { timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error(`the test host exited ${r.code ?? "without a code"}: ${r.stderr.trim().split("\n").slice(-2).join(" ")}`);
    return decodePng(readFileSync(join(out, "tick-0.png")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
