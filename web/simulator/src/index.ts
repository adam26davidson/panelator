export { canonicalConfig } from "./config.ts";
export {
  type ConformanceFiles,
  type ConformanceScene,
  frameSha256,
  profileEnvironment,
  readScene,
  runConformance,
} from "./conformance.ts";
export { SimulatorError } from "./errors.ts";
export { type Font, fontText, parseFont, parseHexFont } from "./font.ts";
export {
  eastOffsetSeconds,
  type FrameContext,
  type LiveOptions,
  type LiveRun,
  liveEnvironment,
  presentFrame,
  runLive,
} from "./live.ts";
export { type LoadedModule, loadModule } from "./module.ts";
export {
  type Asset,
  createScene,
  type Environment,
  type LogLine,
  type PlacementInfo,
  type PlacementSpec,
  Scene,
  type SceneInit,
} from "./scene.ts";
export { createStore, Store } from "./store.ts";

/** The browser does not emulate the board's per-call time budget: a call over it completes. */
export const OVERRUNS = "not-emulated";
