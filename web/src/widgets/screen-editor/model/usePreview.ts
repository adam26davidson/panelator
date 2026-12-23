import { createScene, type Environment, type LiveRun, runLive, type Scene } from "@panelator/simulator";
import { type RefObject, useEffect, useRef, useState } from "react";
import { screenScene } from "@/entities/screen";
import { loadFonts, loadRow, MODULE_TABLE } from "@/entities/widget";
import type { ScreenConfig } from "@/shared/api";
import type { LedPanelHandle } from "@/shared/ui";
import { boardEnvironment, type ZoneState } from "./boardEnvironment";
import { DraftStores } from "./draftStores";

const REBUILD_MS = 100;

/** The draft's stores (spec 378 AC-18): in this module only, never persisted or sent. */
const draftStores = new DraftStores();

/** What the preview shows: the draft of opening `openings`, or the applied screen (which has no stores of the draft). */
export interface PreviewSource {
  view: "draft" | "applied";
  openings: number;
}

/** `value` as it was `ms` after it last changed. */
function useDebounced<T>(value: T, ms: number): T {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setShown(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return shown;
}

async function build(config: ScreenConfig, source: PreviewSource, environment: Environment): Promise<Scene | null> {
  const scene = screenScene(config, MODULE_TABLE);
  if (scene.placements.length === 0) return null;
  const modules = await Promise.all(
    scene.placements.map((p) => {
      const row = MODULE_TABLE.find((r) => r.file === `${p.module}.wasm`);
      return loadRow(row as NonNullable<typeof row>);
    }),
  );
  const fonts = await loadFonts(modules);
  // The ids of the scene's placements are the config's placements that are not in `missing`, in order.
  const stores = source.view === "draft" ? draftStores.reconcile(source.openings, config.placements) : undefined;
  const ids = config.placements.filter((p) => !scene.missing.includes(p.id)).map((p) => p.id);
  return createScene({
    panel: scene.panel,
    fonts,
    assets: [],
    placements: scene.placements.map((p, i) => {
      const store = stores?.get(ids[i] as string);
      return { ...p, name: p.module, module: modules[i] as never, ...(store ? { store } : {}) };
    }),
    environment,
  });
}

/**
 * Runs `screenScene(config)` in the engine with the browser's time and the board's timezone (spec 249) and draws its frames on `panel`
 * (spec 230 AC-13). A change of `config` rebuilds the scene at most every 100 ms; the time continues because the scene
 * reads the wall clock. A failure is returned as its message; the next change, or `again()`, rebuilds.
 */
export function usePreview(
  config: ScreenConfig,
  panel: RefObject<LedPanelHandle | null>,
  enabled: boolean,
  zone: ZoneState,
  source: PreviewSource = { view: "draft", openings: 0 },
) {
  // The environment reads the zone from this ref on every tick: a change takes effect without rebuilding the scene.
  const zoneRef = useRef(zone);
  zoneRef.current = zone;
  const [environment] = useState(() => boardEnvironment(zoneRef));
  const ready = zone.kind !== "pending";
  // The config, the view and the opening travel together through one debounce, so that a build never pairs the applied
  // config with the draft's stores, or one draft's config with another's.
  const key = JSON.stringify({ config, source });
  const settled = useDebounced(key, REBUILD_MS);
  // The stores follow every change of the draft's config, also while no scene is built.
  useEffect(() => {
    const now = JSON.parse(settled) as { config: ScreenConfig; source: PreviewSource };
    if (now.source.view === "draft") draftStores.reconcile(now.source.openings, now.config.placements);
  }, [settled]);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !ready) return;
    let cancelled = false;
    let run: LiveRun | undefined;
    setError(null);
    const fail = (e: unknown) => {
      run?.stop();
      if (!cancelled) setError(e instanceof Error ? e.message : String(e));
    };
    const now = JSON.parse(settled) as { config: ScreenConfig; source: PreviewSource };
    build(now.config, now.source, environment)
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
  }, [settled, attempt, enabled, ready, panel, environment]);

  return { error, again: () => setAttempt((n) => n + 1) };
}
