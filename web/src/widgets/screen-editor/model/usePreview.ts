import { createScene, type LiveRun, liveEnvironment, runLive, type Scene } from "@panelator/simulator";
import { type RefObject, useEffect, useState } from "react";
import { screenScene } from "@/entities/screen";
import { loadFonts, loadRow, MODULE_TABLE } from "@/entities/widget";
import type { ScreenConfig } from "@/shared/api";
import type { LedPanelHandle } from "@/shared/ui";

const REBUILD_MS = 100;

/** `value` as it was `ms` after it last changed. */
function useDebounced<T>(value: T, ms: number): T {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setShown(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return shown;
}

async function build(config: ScreenConfig): Promise<Scene | null> {
  const scene = screenScene(config, MODULE_TABLE);
  if (scene.placements.length === 0) return null;
  const [fonts, ...modules] = await Promise.all([
    loadFonts(),
    ...scene.placements.map((p) => {
      const row = MODULE_TABLE.find((r) => r.file === `${p.module}.wasm`);
      return loadRow(row as NonNullable<typeof row>);
    }),
  ]);
  return createScene({
    panel: scene.panel,
    fonts: fonts as Awaited<ReturnType<typeof loadFonts>>,
    assets: [],
    placements: scene.placements.map((p, i) => ({ ...p, name: p.module, module: modules[i] as never })),
    environment: liveEnvironment(),
  });
}

/**
 * Runs `screenScene(config)` in the engine with the browser's time and timezone and draws its frames on `panel`
 * (spec 230 AC-13). A change of `config` rebuilds the scene at most every 100 ms; the time continues because the scene
 * reads the wall clock. A failure is returned as its message; the next change, or `again()`, rebuilds.
 */
export function usePreview(config: ScreenConfig, panel: RefObject<LedPanelHandle | null>, enabled: boolean) {
  const key = JSON.stringify(config);
  const settled = useDebounced(key, REBUILD_MS);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `settled` is the serialised config
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let run: LiveRun | undefined;
    setError(null);
    const fail = (e: unknown) => {
      run?.stop();
      if (!cancelled) setError(e instanceof Error ? e.message : String(e));
    };
    build(JSON.parse(settled) as ScreenConfig)
      .then((scene) => {
        if (cancelled) return;
        if (!scene) {
          panel.current?.draw(null);
          return;
        }
        run = runLive(scene, {
          // the frame is drawn by the panel view, from the scene's frame after each tick
          context: {
            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
            putImageData: () => undefined,
          },
          clock: () => performance.now(),
          requestFrame: (cb) => requestAnimationFrame(cb),
          onTick: () => panel.current?.draw(scene.frame),
          onError: fail,
        });
      })
      .catch(fail);
    return () => {
      cancelled = true;
      run?.stop();
    };
  }, [settled, attempt, enabled, panel]);

  return { error, again: () => setAttempt((n) => n + 1) };
}
