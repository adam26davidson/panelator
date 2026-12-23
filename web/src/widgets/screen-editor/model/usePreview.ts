import { type Asset, createScene, type Environment, type LiveRun, runLive, type Scene } from "@panelator/simulator";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { fetchFrames } from "@/entities/asset";
import { screenScene } from "@/entities/screen";
import { loadFonts, loadRow, MODULE_TABLE } from "@/entities/widget";
import type { AssetList, Fit, ScreenConfig, WidgetManifest } from "@/shared/api";
import type { LedPanelHandle } from "@/shared/ui";
import { boardEnvironment, type ZoneState } from "./boardEnvironment";
import { DraftStores } from "./draftStores";
import { imageKeysOf, previewImages } from "./images";
import { logSink, previewLog } from "./previewLog";

const REBUILD_MS = 100;
/** Frames of a name not yet held are asked for once the draft's frames have stood unchanged this long (spec 379 AC-15). */
const FRAMES_MS = 500;

/** What the preview needs to give a widget the frames of its images (spec 379 AC-14, AC-15). */
export interface PreviewImagesInput {
  board: string;
  catalogue: readonly WidgetManifest[];
  list: AssetList | undefined;
  /** The frames request; stories and tests give their own. */
  load?: (
    board: string,
    asset: string,
    width: number,
    height: number,
    fit: Fit,
    signal: AbortSignal,
  ) => Promise<Uint8Array>;
}

/** A placement's note on its outline while its image is not ready (AC-15). */
type PreviewNote = "loading image" | "image failed";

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

async function build(
  config: ScreenConfig,
  source: PreviewSource,
  environment: Environment,
  assets: Asset[],
): Promise<Scene | null> {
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
  // The lines of a scene of the draft are kept by placement (spec 382 AC-5); the restart entry comes before `pn_init`'s.
  if (source.view === "draft") {
    previewLog.reconcile(source.openings, config.placements);
    previewLog.started(ids);
  }
  return createScene({
    panel: scene.panel,
    fonts: fonts as Awaited<ReturnType<typeof loadFonts>>,
    assets,
    placements: scene.placements.map((p, i) => {
      const store = stores?.get(ids[i] as string);
      return { ...p, name: p.module, module: modules[i] as never, ...(store ? { store } : {}) };
    }),
    environment,
    ...(source.view === "draft" ? { onLog: logSink(previewLog, ids) } : {}),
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
  images?: PreviewImagesInput,
  source: PreviewSource = { view: "draft", openings: 0 },
) {
  // The environment reads the zone from this ref on every tick: a change takes effect without rebuilding the scene.
  const zoneRef = useRef(zone);
  zoneRef.current = zone;
  const [environment] = useState(() => boardEnvironment(zoneRef));
  const ready = zone.kind !== "pending";
  const [attempt, setAttempt] = useState(0);
  const frames = useFrames(config, images, attempt);
  // The config, the view and the opening travel together through one debounce, so that a build never pairs the applied
  // config with the draft's stores, or one draft's config with another's.
  const key = JSON.stringify({ config: frames.config, source });
  const settled = useDebounced(key, REBUILD_MS);
  // The stores follow every change of the draft's config, also while no scene is built.
  useEffect(() => {
    const now = JSON.parse(settled) as { config: ScreenConfig; source: PreviewSource };
    if (now.source.view === "draft") {
      draftStores.reconcile(now.source.openings, now.config.placements);
      previewLog.reconcile(now.source.openings, now.config.placements);
    }
  }, [settled]);
  const assetsRef = useRef(frames.assets);
  assetsRef.current = frames.assets;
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
    build(now.config, now.source, environment, assetsRef.current)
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

  return {
    error,
    notes: frames.notes,
    imageError: frames.imageError,
    again: () => {
      frames.retry();
      setAttempt((n) => n + 1);
    },
  };
}

type Held = { name: string; width: number; height: number; frames: number; bytes: Uint8Array };

/**
 * Holds the frames of the images a screen names, by name, while the screen shown names them (spec 379 AC-14, AC-15):
 * asks for a name not yet held after `FRAMES_MS` without a change of the names, aborts a request whose name is no
 * longer named, and returns the config the engine runs: a key whose frames are not held is left out.
 */
function useFrames(config: ScreenConfig, images: PreviewImagesInput | undefined, attempt: number) {
  const held = useRef(new Map<string, Held>());
  const failed = useRef(new Map<string, string>());
  const inflight = useRef(new Map<string, AbortController>());
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((n) => n + 1);
  const resolved = useMemo(
    () => (images ? previewImages(config, images.catalogue, images.list) : null),
    [config, images?.catalogue, images?.list, images !== undefined],
  );
  const latest = useRef({ resolved, images });
  latest.current = { resolved, images };
  const names = resolved?.wanted.map((w) => w.name).join("\n") ?? "";
  const settledNames = useDebounced(names, FRAMES_MS);

  // A name no longer named: its request is aborted and its frames and failure are dropped.
  useEffect(() => {
    const wanted = new Set(names === "" ? [] : names.split("\n"));
    let changed = false;
    for (const [name, ctl] of inflight.current)
      if (!wanted.has(name)) {
        ctl.abort();
        inflight.current.delete(name);
      }
    for (const name of [...held.current.keys()])
      if (!wanted.has(name)) {
        held.current.delete(name);
        changed = true;
      }
    for (const name of [...failed.current.keys()])
      if (!wanted.has(name)) {
        failed.current.delete(name);
        changed = true;
      }
    if (changed) bump();
  }, [names]);

  // A name not yet held is asked for once the names have stood unchanged.
  useEffect(() => {
    const { resolved: r, images: i } = latest.current;
    if (!r || !i) return;
    const settled = new Set(settledNames === "" ? [] : settledNames.split("\n"));
    const load = i.load ?? fetchFrames;
    for (const w of r.wanted) {
      if (
        !settled.has(w.name) ||
        held.current.has(w.name) ||
        failed.current.has(w.name) ||
        inflight.current.has(w.name)
      )
        continue;
      const ctl = new AbortController();
      inflight.current.set(w.name, ctl);
      const fail = (message: string) => {
        failed.current.set(w.name, message);
        bump();
      };
      load(i.board, w.asset, w.width, w.height, w.fit, ctl.signal).then(
        (bytes) => {
          if (ctl.signal.aborted) return;
          inflight.current.delete(w.name);
          const expected = w.width * w.height * 3 * w.frames;
          if (bytes.length !== expected)
            return fail(
              `The frames of ${w.name} are ${bytes.length} bytes long, not the ${expected} that ${w.width} × ${w.height} needs.`,
            );
          held.current.set(w.name, { name: w.name, width: w.width, height: w.height, frames: w.frames, bytes });
          bump();
        },
        (e: unknown) => {
          if (ctl.signal.aborted) return;
          inflight.current.delete(w.name);
          fail(e instanceof Error ? e.message : String(e));
        },
      );
    }
  }, [settledNames, attempt]);

  useEffect(
    () => () => {
      for (const ctl of inflight.current.values()) ctl.abort();
      inflight.current.clear();
    },
    [],
  );
  return useMemo(() => {
    if (!resolved || !images)
      return {
        config,
        assets: [] as Asset[],
        notes: {} as Record<string, PreviewNote>,
        imageError: null,
        retry: () => undefined,
      };
    const keys = imageKeysOf(images.catalogue);
    const notes: Record<string, PreviewNote> = {};
    const failures: { message: string; placements: string[]; image: string }[] = [];
    const placements = resolved.config.placements.map((p) => {
      const out = { ...p.config };
      for (const key of keys(p)) {
        const v = out[key] as { name?: unknown } | undefined;
        if (!v || typeof v.name !== "string" || held.current.has(v.name)) continue;
        delete out[key];
        const message = failed.current.get(v.name);
        if (message !== undefined) {
          notes[p.id] = "image failed";
          const asset = resolved.wanted.find((w) => w.name === v.name)?.asset;
          const image = images.list?.assets.find((a) => a.id === asset)?.name ?? "";
          failures.push({ message, placements: [p.id], image });
        } else if (notes[p.id] === undefined) notes[p.id] = "loading image";
      }
      return { ...p, config: out };
    });
    const assets = [...held.current.values()].filter((h) => resolved.wanted.some((w) => w.name === h.name)) as Asset[];
    return {
      config: { ...resolved.config, placements },
      assets,
      notes,
      imageError: failures[0]
        ? {
            message: failures[0].message,
            placements: failures.flatMap((f) => f.placements),
            images: [...new Set(failures.map((f) => f.image).filter((n) => n !== ""))],
          }
        : null,
      retry: () => {
        failed.current.clear();
        bump();
      },
    };
  }, [resolved, images, config, version]);
}
