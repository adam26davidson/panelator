# Conformance suite

The material every host of [widget ABI 0.3](../../docs/widget-abi.md) is tested against: the
device runtime, the browser engine and the Rust test host (`sdk/rust/test-host`, the reference).
Same module, same scene, same frames, in every host (product spec 13).

| Path | What it is |
|---|---|
| `scenes/*.json` | A scene: a panel size, a start time and timezone, assets, placements (module, position, size, z, opacity, config, seed) and the ticks to capture. Format: the document's "The conformance profile". |
| `fonts/` | `spleen-5x8.bdf` (font 1) and `spleen-8x16.bdf` (font 2), unmodified from Spleen release **2.3.0** (<https://github.com/fcambus/spleen>), with its licence, `LICENSE-spleen` (BSD 2-Clause). `unifont-18.0.02.bdf.gz` (font 3), the BDF file of GNU Unifont release **18.0.02** (<https://unifoundry.com/unifont/>) as the release distributes it, with the release's `OFL-1.1.txt` as `LICENSE-unifont`: the font is dual-licensed and panelator uses it under the SIL Open Font License 1.1. `unscii-8.hex` (font 4), `fontfiles/unscii-8.hex` of Unscii **2.1** by Viznut (<https://github.com/viznut/unscii>, commit `257b4dfeb50651510fe8b9cf4f151a148a4490e4`), unmodified, with that commit's `README.md` as `LICENSE-unscii`: its statement makes the font public domain or CC-0, except for files derived from Unifont that this font does not use (it is read in its hex form and not converted with `hex2bdf.pl`). Unscii-8 stands in the place of truffle-shuffle, whose licence forbids redistributing it as a font. The SHA-256 of each file is checked by `sdk/rust/test-host/tests/fonts.rs`. |
| `assets/spike-image.rgb` | 24,576 bytes: 128 by 64 raw RGB, one frame. Pixel `(x, y)`: `R = x * 255 / 127`, `G = y * 255 / 63`, `B = 255` when `x / 8 + y / 8` is even, else 0. |
| `assets/image-still-64x32.rgb`, `assets/image-gif-64x32.rgb`, `assets/image-still-8x8.rgb`, `assets/image-gif-8x8.rgb` | Raw RGB for the image widget's scenes (spec 384), pixel `(x, y)` of frame `f`: still 64 by 32, 6,144 bytes, `(x * 4, y * 8, 255 - x * 4)`; gif 64 by 32, 3 frames, 18,432 bytes, the still's pixel with its channels rotated left `f` places; still 8 by 8, 192 bytes, `(x * 32, y * 32, 255 - x * 32)`; gif 8 by 8, 5 frames, 960 bytes, `(f * 60, 255 - f * 60, (x + y) * 16)`. Checked against these formulas by `widgets/image/tests/assets.rs`. |
| `config/vectors.json` | The config vectors: `cases` (a config's text as a scene file could hold it, and its canonical form's bytes as text) and `rejected` (texts that are not a config). A host parses `config` with the parser it reads scenes with. The entries named `depth-*` pin the nesting bound of the document's "Config": a config's depth counts the objects and arrays on a path from its root object (depth 1), at most 64. Each shape has an accepted entry at 64 and a rejected one at 65. |
| `screen-scene/vectors.json` | The screen-to-scene vectors (spec 242): `cases`, each a screen (a stem of `schemas/product/fixtures/`), a module table, the panel, the scene placements expected (module, position, size, z, opacity, config text) and the ids of placements with no row. Read by the web unit test `web/src/entities/screen/model/scene.test.ts` (the editor's `screenScene`) and the firmware host test `test_screen_scene` (the board's `wh_screen_build`). |
| `golden/<scene>/tick-<n>.png` | The composed frame of scene `<scene>` at tick `n`: an 8-bit RGB PNG. |
| `golden/<scene>/frames.json` | The scene's name, the panel size and, per captured tick, the SHA-256 in hex of the frame's raw bytes (RGB, rows top to bottom). |
| `golden/<scene>/log.json` | The lines a scene of `abi` `"0.3"` logged, in order, each with its tick, placement, level and text. Absent for earlier scenes. |

The scenes are `spike-clock`, `spike-scroll` and `spike-image` (one widget each) and `spike` (the
three together: overlap, z-order, a transparent layer over an image, layer opacity below 255), and
the four clock scenes of spec 216: `clock-default` (the default size and config, across midnight),
`clock-minimum` (the minimum size), `clock-formats` (the formats at several sizes) and
`clock-zones` (the timezones, across New York's change to daylight saving time), the two image scenes of spec 384: `image-default` (a still, a gif and two placements with no image, at 64 by 32 on a 128 by 64 panel) and `image-minimum` (the same at 8 by 8 on a 32 by 8 panel), and the three scenes
of ABI 0.2 (spec 347), `abi` `"0.2"`: `conf-fonts` (rows of text in fonts 3, 4 and 2), `conf-scroll`
(the host's scroll of a line, a tall content and a layer-sized content) and `conf-fade` (fades over
`spike-image`) and the three scenes of ABI 0.3 (spec 374), `abi` `"0.3"`: `conf-store-full` (a full store,
and a store of 64 entries), `conf-store-oversize` (an oversized value and keys that are not valid) and
`conf-log-flood` (a burst of log lines against the allowance, beside a probe of the line rules):
sixteen scenes in all. A host is not given a scene whose `abi` is later than its own version; the
board names its scenes in a list of its own until its child (issue #909) adds the scenes of 0.3, and the
browser engine runs all sixteen scenes. A placement's
`module` is any module's name: the modules these scenes name are the three spike widgets, the
built-in `clock` and `image` and the four conformance modules `conf-text`, `conf-motion`, `conf-store` and `conf-log` (no product widgets,
no manifest) in `widgets/`, built by `sdk/rust/build-widgets.sh` into `target/widgets/`. Modules are not committed: any build of the
same sources that conforms must produce the same frames.

## Using it from another host

A host refuses a module whose memory declares no maximum or one over 4 pages, as the document's
"Module form and limits" says.

1. Read a scene. A placement of a scene of `abi` `"0.3"` has a `store`, an object of strings: start
   its key-value store from it. Load each placement's module by name (`spike-clock` is `spike-clock.wasm`),
   give it a layer of the placement's size and the config in the document's canonical form, and
   call `pn_init` and then `pn_update` as the document's stepping rules say, with the clock and the
   random sequence of the conformance profile. Check the host's canonical form against
   `config/vectors.json`: each of `cases` gives `canonical` byte for byte, and each of `rejected`
   is refused.
2. Compose the frame at each captured tick with the document's integer formula.
3. Compare with `golden/<scene>/tick-<n>.png`, or, if the host cannot read PNG (the board), print
   the SHA-256 of the raw RGB bytes and compare it with `frames.json`. For a scene of `abi` `"0.3"`
   also compare the lines the host took with `log.json` when the host can show them to a test;
   otherwise compare the frames alone.

## The Rust test host

```
panelator-test-host run   <scene> --modules <dir> --out <dir>
panelator-test-host check <scene> --modules <dir> --golden <dir> [--actual <dir>]
panelator-test-host cost <scene> --modules <dir>
panelator-test-host inspect <module>
panelator-test-host manifest <manifest.json> <module.wasm>
```

`cost` runs a scene and prints, for each placement, its calls of `pn_update` and the largest fuel,
number of glyphs and number of glyph cell pixels (each glyph's width times height, summed) of one
call of `pn_init` or `pn_update`, and the glyphs drawn by `pn_init` and after it. The host counts
glyph data and fuel, not microseconds (spec 347 section 4 turns them into an estimate).

`manifest` exits 0 when the manifest's `abi`, `update_hz` and `size.default` are the module's
declarations and its `storage_bytes` is at most 4096 and is 0 exactly when the module imports none of
`kv_get`, `kv_set` and `kv_delete`, else 1 after naming each field that differs with both values (the
document's "The manifest"); it does not validate the manifest. `run` writes and `check` compares
`log.json` for scenes of `"0.3"`.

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

writes `golden/<scene>/` for the sixteen scenes, the four spike scenes, the four clock scenes, the two image scenes, the three of ABI 0.2 and the three of ABI 0.3, and
nothing else. `assets/spike-image.rgb` is
committed; were it ever missing, it is written first (the scenes cannot load without it, and the
`golden_` filter does not select the test that writes it) by

```
PANELATOR_BLESS=1 cargo nextest run -p panelator-test-host the_spike_image_asset_is_its_formula
```

Then open the PNGs and say in the pull request which frames changed and why. CI never sets
`PANELATOR_BLESS`.
