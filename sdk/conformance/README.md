# Conformance suite

The material every host of [widget ABI 0.1](../../docs/widget-abi.md) is tested against: the
device runtime, the browser engine and the Rust test host (`sdk/rust/test-host`, the reference).
Same module, same scene, same frames, in every host (product spec 13).

| Path | What it is |
|---|---|
| `scenes/*.json` | A scene: a panel size, a start time and timezone, assets, placements (module, position, size, z, opacity, config, seed) and the ticks to capture. Format: the document's "The conformance profile". |
| `fonts/` | `spleen-5x8.bdf` (font 1) and `spleen-8x16.bdf` (font 2), unmodified from Spleen release **2.3.0** (<https://github.com/fcambus/spleen>), with its licence, `LICENSE-spleen` (BSD 2-Clause). |
| `assets/spike-image.rgb` | 24,576 bytes: 128 by 64 raw RGB, one frame. Pixel `(x, y)`: `R = x * 255 / 127`, `G = y * 255 / 63`, `B = 255` when `x / 8 + y / 8` is even, else 0. |
| `config/vectors.json` | The config vectors: `cases` (a config's text as a scene file could hold it, and its canonical form's bytes as text) and `rejected` (texts that are not a config). A host parses `config` with the parser it reads scenes with. The entries named `depth-*` pin the nesting bound of the document's "Config": a config's depth counts the objects and arrays on a path from its root object (depth 1), at most 64. Each shape has an accepted entry at 64 and a rejected one at 65. |
| `screen-scene/vectors.json` | The screen-to-scene vectors (spec 242): `cases`, each a screen (a stem of `schemas/product/fixtures/`), a module table, the panel, the scene placements expected (module, position, size, z, opacity, config text) and the ids of placements with no row. Read by the web unit test `web/src/entities/screen/model/scene.test.ts` (the editor's `screenScene`) and the firmware host test `test_screen_scene` (the board's `wh_screen_build`). |
| `golden/<scene>/tick-<n>.png` | The composed frame of scene `<scene>` at tick `n`: an 8-bit RGB PNG. |
| `golden/<scene>/frames.json` | The scene's name, the panel size and, per captured tick, the SHA-256 in hex of the frame's raw bytes (RGB, rows top to bottom). |

The scenes are `spike-clock`, `spike-scroll` and `spike-image` (one widget each) and `spike` (the
three together: overlap, z-order, a transparent layer over an image, layer opacity below 255), and
the four clock scenes of spec 216: `clock-default` (the default size and config, across midnight),
`clock-minimum` (the minimum size), `clock-formats` (the formats at several sizes) and
`clock-zones` (the timezones, across New York's change to daylight saving time). A placement's
`module` is any module's name: the modules these scenes name are the three spike widgets and the
built-in `clock` in `widgets/`, built by `sdk/rust/build-widgets.sh` into `target/widgets/`. Modules are not committed: any build of the
same sources that conforms must produce the same frames.

## Using it from another host

A host refuses a module whose memory declares no maximum or one over 4 pages, as the document's
"Module form and limits" says.

1. Read a scene. Load each placement's module by name (`spike-clock` is `spike-clock.wasm`),
   give it a layer of the placement's size and the config in the document's canonical form, and
   call `pn_init` and then `pn_update` as the document's stepping rules say, with the clock and the
   random sequence of the conformance profile. Check the host's canonical form against
   `config/vectors.json`: each of `cases` gives `canonical` byte for byte, and each of `rejected`
   is refused.
2. Compose the frame at each captured tick with the document's integer formula.
3. Compare with `golden/<scene>/tick-<n>.png`, or, if the host cannot read PNG (the board), print
   the SHA-256 of the raw RGB bytes and compare it with `frames.json`.

## The Rust test host

```
panelator-test-host run   <scene> --modules <dir> --out <dir>
panelator-test-host check <scene> --modules <dir> --golden <dir> [--actual <dir>]
panelator-test-host inspect <module>
panelator-test-host manifest <manifest.json> <module.wasm>
```

`manifest` exits 0 when the manifest's `abi`, `update_hz` and `size.default` are the module's
declarations, else 1 after naming each field that differs with both values (the document's "The
manifest"); it does not validate the manifest.

`check` exits 0 when every captured frame equals its golden frame, else 1 after printing the first
differing tick and pixel with both colours (`--actual` keeps the frames it produced).
`cargo nextest run` runs one golden test per scene, the consistency tests of this directory and
the three-way test that the document's import table, the host and the SDK agree.

## Regenerating frames

Only when a spec changes what a frame shows, never to make a failing test pass:

```
sdk/rust/build-widgets.sh
PANELATOR_BLESS=1 cargo nextest run -p panelator-test-host golden_
```

writes `golden/<scene>/` for the eight scenes, the four spike scenes and the four clock scenes, and
nothing else. `assets/spike-image.rgb` is
committed; were it ever missing, it is written first (the scenes cannot load without it, and the
`golden_` filter does not select the test that writes it) by

```
PANELATOR_BLESS=1 cargo nextest run -p panelator-test-host the_spike_image_asset_is_its_formula
```

Then open the PNGs and say in the pull request which frames changed and why. CI never sets
`PANELATOR_BLESS`.
