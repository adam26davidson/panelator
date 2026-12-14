# @panelator/simulator

The simulator engine (spec 115): a host of [widget ABI 0.1](../../docs/widget-abi.md) written in
TypeScript. It loads the identical WASM modules with the browser's own WebAssembly engine, gives them
the sixteen imports, keeps one retained RGBA layer per placement, steps placements by the document's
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
- `parseFont(bdfText)`: the engine holds no font data; it parses the two BDF files it is given.
- `createScene({ panel, fonts, assets, placements, environment })`, then `scene.step(tick?)`,
  `scene.tick`, `scene.frame`, `scene.panel`, `scene.placements`. Each placement's instance has the four declarations
  called, once and in the table's order, before any `pn_init`; `createScene` fails with a `SimulatorError` of rule
  `declarations` when one of them calls an import, traps or answers otherwise than the loaded module.
- `readScene(json)`, `runConformance(scene, files)`, `frameSha256(frame)`: the conformance profile.
- `presentFrame(context, frame, width, height)`: one canvas pixel per LED.
- `runLive(scene, { context, clock, requestFrame, onTick, onError })` and `liveEnvironment()`.
- `SimulatorError`: carries the rule, or the placement, module, export and tick.

## Testing a host against the suite

`runConformance(readScene(sceneJson), { modules, assets, fonts })` runs a scene of
`sdk/conformance/` as the document's profile says and returns a copy of the frame at each captured
tick; compare each with `golden/<scene>/tick-<n>.png` or its hash in `frames.json`. `pnpm test` in
this package builds the modules (`sdk/rust/build-widgets.sh`, which needs the toolchain of
`rust-toolchain.toml`) and runs the eight scenes under Node. The same function runs in Chromium in the
app's `e2e`. The engine never writes a golden file.

## Known limits

- **No fuel.** A browser cannot stop a call that never returns; it blocks the page. The overrun rule
  and running the engine in a worker come with the later part of the ABI.
- **No feature check.** The browser cannot be told to refuse a WebAssembly feature; the Rust test
  host's load check is the check of a module's form.
