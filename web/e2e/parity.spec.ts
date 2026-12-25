import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { build } from "vite";

// Spec 230 AC-21: an applied screen goes through the editor's own mapping (`screenScene`) and runs in Chromium and in the
// Rust test host; the frames of the ticks 0, 60 and 120 must be identical. The editor's mapping, the engine and the
// module table are bundled by Vite from the app's source, as spec 115's conformance test bundles the engine.
const repo = join(import.meta.dirname, "..", "..");
const suite = join(repo, "sdk", "conformance");
const START_UNIX_MS = 1798757998000;
const TICKS = [0, 60, 120];
const b64 = (path: string) => readFileSync(path).toString("base64");

type Sim = {
  MODULE_TABLE: unknown;
  screenScene(config: unknown, table: unknown): { panel: unknown; placements: unknown[]; missing: string[] };
  readScene(text: string): unknown;
  runConformance(scene: unknown, files: unknown): Promise<{ tick: number; frame: Uint8Array }[]>;
  frameSha256(frame: Uint8Array): Promise<string>;
};

// Spec 462 AC-1: the directory is removed in a hook, which Playwright runs after a pass, a failure and a timeout; a
// `finally` in the body may never run when the test times out.
let parityDir: string | undefined;
test.afterEach(() => {
  if (parityDir === undefined) return;
  const path = parityDir;
  parityDir = undefined;
  rmSync(path, { recursive: true, force: true });
});

test("the applied screen's frames equal the Rust test host's, tick by tick", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one run is enough: the frames do not depend on the viewport");
  test.setTimeout(540_000); // a cold `cargo run --release` builds the test host first

  const output = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      lib: { entry: join(repo, "web", "e2e", "parity.entry.ts"), name: "PanelatorSim", formats: ["iife"] },
    },
  });
  const bundles = Array.isArray(output) ? output : [output];
  const engine = (bundles[0] as { output: { code: string }[] }).output[0]?.code ?? "";
  expect(engine.length).toBeGreaterThan(1000);
  await page.route("**/__engine.js", (route) => route.fulfill({ contentType: "text/javascript", body: engine }));
  await page.goto("/");
  await page.addScriptTag({ url: "/__engine.js" });

  // The fixture through the editor's own mapping.
  const applied = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "applied-screen.json"), "utf8")) as {
    config: unknown;
  };
  const mapped = await page.evaluate((config) => {
    const sim = (window as unknown as { PanelatorSim: Sim }).PanelatorSim;
    return sim.screenScene(config, sim.MODULE_TABLE);
  }, applied.config);
  expect(
    mapped.missing,
    "every placement of the fixture has a module row (a clock version bump must follow the fixture)",
  ).toEqual([]);
  expect(mapped.placements).toHaveLength(3);

  const sceneText = JSON.stringify({
    abi: "0.1",
    panel: mapped.panel,
    start_unix_ms: START_UNIX_MS,
    utc_offset_s: 3600,
    ticks: TICKS,
    assets: [],
    placements: mapped.placements,
  });
  const dir = mkdtempSync(join(tmpdir(), "panelator-parity-"));
  parityDir = dir;
  const scenePath = join(dir, "scene.json");
  const outDir = join(dir, "out");
  writeFileSync(scenePath, sceneText);
  execFileSync(
    "cargo",
    [
      "run",
      "--release",
      "--locked",
      "-p",
      "panelator-test-host",
      "--",
      "run",
      scenePath,
      "--modules",
      join(repo, "target", "widgets"),
      "--out",
      outDir,
    ],
    { cwd: repo, stdio: "pipe", maxBuffer: 64 * 2 ** 20 },
  );
  const host = JSON.parse(readFileSync(join(outDir, "frames.json"), "utf8")) as {
    frames: { tick: number; sha256: string }[];
  };
  expect(
    host.frames.map((f) => f.tick),
    "the test host wrote a frame for each tick",
  ).toEqual(TICKS);

  const files = {
    modules: { clock: b64(join(repo, "target", "widgets", "clock.wasm")) },
    fonts: {
      1: readFileSync(join(suite, "fonts", "spleen-5x8.bdf"), "utf8"),
      2: readFileSync(join(suite, "fonts", "spleen-8x16.bdf"), "utf8"),
    },
  };
  const browser = await page.evaluate(
    async ({ sceneText, files }) => {
      const sim = (window as unknown as { PanelatorSim: Sim }).PanelatorSim;
      const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const frames = await sim.runConformance(sim.readScene(sceneText), {
        modules: Object.fromEntries(Object.entries(files.modules).map(([k, v]) => [k, bytes(v)])),
        assets: {},
        fonts: files.fonts,
      });
      const out: { tick: number; sha: string }[] = [];
      for (const f of frames) out.push({ tick: f.tick, sha: await sim.frameSha256(f.frame) });
      return out;
    },
    { sceneText, files },
  );
  expect(
    browser.map((f) => f.tick),
    "the browser produced a frame for each tick",
  ).toEqual(TICKS);
  for (const tick of TICKS) {
    const want = host.frames.find((f) => f.tick === tick)?.sha256;
    const got = browser.find((f) => f.tick === tick)?.sha;
    console.log(`parity tick ${tick}: browser ${got} test host ${want}`);
    expect(got, `tick ${tick}`).toBe(want);
  }
});
