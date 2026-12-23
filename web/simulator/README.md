# @panelator/simulator

The simulator engine (spec 115): a host of [widget ABI 0.3](../../docs/widget-abi.md) written in
TypeScript. It loads the identical WASM modules with the browser's own WebAssembly engine, gives them
the twenty-three imports, keeps one retained RGBA content per placement (scrolled and faded by the engine), steps placements by the document's
due rule and composes the layers into an RGB frame with its integer formula. **`docs/widget-abi.md` is
the specification**; where this package and the document differ, the document is right. The panel's
size is an argument everywhere. The core runs unchanged under Node, in a page and in a worker; only
`presentFrame` and `runLive` name browser types, and they take the canvas context, the frame function
and the clock as arguments.

## Public functions

- `loadModule(bytes)`: checks the module's form (signatures, memory, start function, version, declarations). A module
  must declare a memory maximum of at most 4 pages.
- `canonicalConfig(config)`: the bytes a module reads as its placement's config, which are the document's canonical
  form (RFC 8785) whatever order the object's members are in. `createScene` and `readScene` refuse a config that is not
  JSON data, a panel or a placement outside the document's size bounds, and an asset whose width, height or frame
  count is outside the document's bounds.
- `parseFont(bdfText)`, `parseHexFont(hexText)` and `fontText(bytes)`: the engine holds no font data. Four fonts are
  given in `SceneInit.fonts` as `{ 1, 2, 3?, 4? }`: Spleen 5x8 and 8x16 (BDF), Unifont (BDF, `fontText` gunzips the
  release's `.gz`) and Unscii-8 (`parseHexFont`). A placement whose module states 0.2 or later needs fonts 3 and 4
  (`createScene` fails with rule `fonts` without them); for a module that states 0.1 they are unknown ids.
- `createStore(entries?)`: the `Store` of a placement (ABI 0.3), passed as `PlacementSpec.store`. The engine changes it
  in place and the embedding page keeps it; one `Store` serves one placement. `SceneInit.onLog` receives each line the
  log takes as `{ tick, placement, level, text }`, after the call of `pn_init` or `pn_update` that wrote it.
- `createScene({ panel, fonts, assets, placements, environment })`, then `scene.step(tick?)`,
  `scene.tick`, `scene.frame`, `scene.panel`, `scene.placements`. Each placement's instance has the four declarations
  called, once and in the table's order, before any `pn_init`; `createScene` fails with a `SimulatorError` of rule
  `declarations` when one of them calls an import, traps or answers otherwise than the loaded module.
- `readScene(json)`, `runConformance(scene, files)`, `frameSha256(frame)`: the conformance profile.
- `presentFrame(context, frame, width, height)`: one canvas pixel per LED.
- `runLive(scene, { context, clock, requestFrame, onTick, onError })` and `liveEnvironment()`.
- `SimulatorError`: carries the rule, or the placement, module, export and tick.

## Testing a host against the suite

`runConformance(readScene(sceneJson), { modules, assets, fonts }, { onLog })` runs a scene of
`sdk/conformance/` as the document's profile says and returns a copy of the frame at each captured
tick; compare each with `golden/<scene>/tick-<n>.png` or its hash in `frames.json`. `pnpm test` in
this package builds the modules (`sdk/rust/build-widgets.sh`, which needs the toolchain of
`rust-toolchain.toml`) and runs the fourteen scenes under Node, with the lines of the three scenes of 0.3 (`onLog`, `golden/<scene>/log.json`). The same function runs in Chromium in the
app's `e2e`. The engine never writes a golden file.

## Known limits

- **Overruns are not emulated** (`OVERRUNS` is `"not-emulated"`). The engine neither counts nor times a call: a call
  over the board's per-call budget completes here, and a call that never returns blocks the page. The editor says so.
  Running the engine in a worker is not done.
- **No feature check.** The browser cannot be told to refuse a WebAssembly feature; the Rust test
  host's load check is the check of a module's form.
