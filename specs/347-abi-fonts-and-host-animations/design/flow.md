# ABI 0.2 conformance scenes design: strings, positions and colours (spec 347)

The three screens of spec 347 section 7, as Storybook stories in this directory, each rendered at
mobile (390 × 844), tablet (820 × 1180) and desktop (1440 × 900) by spec 029's renderer. Each
screen shows the 128 by 64 panel of one scene of AC-12 as raw pixels, one flat square per LED,
enlarged, on black, with no emulated LED look, and under it the tables of what is drawn where and
the scene file. Tokens are in `tokens.html`; the form follows spec 107's `design/flow.md`.

This file is the binding part of the design: **the implementation takes every string, position,
config and colour below.** Positions are layer or content pixels (origin top-left, x right, y down);
colours are `0xRRGGBBAA`. The glyphs in the stories are the real ones (`conf-glyphs.ts`, a subset of
the two files AC-2 and AC-3 name, whose SHA-256 hashes were checked against the spec's), so a
story's frame should equal the golden frame of the same scene and tick. Where `conf-pixels.ts` and
`docs/widget-abi.md` differ on a pixel, the document wins and the strings, positions and colours
stay as designed.

## Screens and their stories

| Screen | Stories | What each frame is |
|---|---|---|
| `conf-fonts` | Default, Rows | `rows`: tick 0 of scene `conf-fonts`, the four rows below |
| `conf-scroll` | Default (all three states), Start, Moving, Wrapped | `start`: tick 0. `moving`: tick 90, the line moved 45 left, its first 41 pixels out on the left. `wrapped`: tick 600, the line once round its content and 140 more |
| `conf-fade` | Default (both states), Half, Gone | `half`: tick 22, `out-in` at level 131 with the image showing through. `gone`: tick 45, `out-in` at level 0 |

## Flow and interaction

There is none. The spec names no transition between the screens: they are three independent scenes
of two test modules that take no input. Nothing on a screen is a control, so there are no tap
targets. A scene changes over time only by the module rules and the host's scroll and fade below.

## The module conf-text (rate 0, states 0.2)

Config: `text` (a string) and `font` (a number, the font id). Its one update, at tick 0, draws:

| # | Element | Call | Position | Colour |
|---|---|---|---|---|
| 1 | Text | `draw_text(font, …)` | first cell at (0, 0) | `0xFFFFFFFF` white |
| 2 | Advance marker | `draw_line` | (adv, 0) to (adv, `font_height(font)` − 1), `adv` the result of element 1 | `0xFFB000FF` amber |

When element 1 returns −1 (an unknown font) element 2 is not drawn. `pn_init` draws nothing; the
layer is otherwise transparent (`0x00000000`). Amber is 11.5 to 1 on black, white 21.0.

## The module conf-motion (rate 1, states 0.2)

Config keys, each optional but `text`:

| Key | Value | Used |
|---|---|---|
| `text` | a string | drawn in Unifont |
| `content` | `[w, h]` | `layer_content(w, h)`; when absent, the layer's own width and height |
| `scroll` | `[vx, vy]` | one `layer_scroll(vx, vy)` in `pn_init` |
| `fade` | `[[level, ticks], …]` | one `layer_fade(level, ticks)` for each pair, in order, in `pn_init` |
| `scroll_at_60` | `[vx, vy]` | one `layer_scroll` in the update at tick 60 |
| `fade_at_60` | `[[level, ticks], …]` | `layer_fade` for each pair, in order, in the update at tick 60, after `scroll_at_60` |

`pn_init` makes these calls, in this order:

| # | Element | Call | Content pixels | Colour |
|---|---|---|---|---|
| 1 | Content | `layer_content(w, h)` | the config's `content`, else the layer's size | every pixel `0x00000000` |
| 2 | Background | `draw_fill` | the whole content | `0x0B1F3AFF` navy, opaque |
| 3 | Text | `draw_text(3, …)` | first cell at (4, 1) | `0xFFFFFFFF` white (16.5 to 1 on navy) |
| 4 | Border | `draw_rect`, not filled | (0, 0), the content's width × height | `0x4FD8FFFF` cyan (9.9 to 1 on navy) |
| 5 | Scroll | `layer_scroll` | the config's `scroll`, when given | |
| 6 | Fade | `layer_fade` per pair | the config's `fade`, when given | |

Every update other than the one at tick 60 does nothing; that one makes the `_at_60` calls and draws
nothing. So after `pn_init` nothing is drawn again, and all motion is the host's.

Decisions behind the numbers:

- **The content is opaque navy with a cyan border**, so on a black panel its extent shows, and the
  wrap of a scrolled content shows as the border's two edges meeting (two columns, two rows, or a
  cross). Over the image of `conf-fade` the navy hides the image at level 255 and lets it through as
  the level falls.
- **The text at (4, 1)** keeps the 16-row Unifont cell clear of the border: every content in the
  scenes is at least 18 high and its text ends at least 7 columns before the right border. The
  border is drawn after the text and touches no glyph cell.
- **Several fades in `pn_init`.** `fade` is a list so that `in` can be set to level 0 at once and then
  faded in from 0, both at tick 0 (AC-6: the second call's `F` is the level at its tick, 0).

## conf-fonts (scene, captured tick 0)

Four placements of `conf-text`, each 128 by 16 at x 0, z 0, opacity 255:

| Placement | y | Seed | Font | Text (JSON) | Advance | Glyphs, cell pixels |
|---|---|---|---|---|---|---|
| `unifont-scripts` | 0 | 1 | 3 | `"Grüße かな 東京"` | 120 | 11, 1,920 |
| `unifont-specials` | 16 | 2 | 3 | `"[\t] [\u0301] [\ud83d\ude00]"` | 104 | 10, 1,408 |
| `unscii` | 32 | 3 | 4 | `"Abc 123 → ╔═╗"` | 104 | 13, 832 |
| `spleen` | 48 | 4 | 2 | `"Grüße かな 東京"` | 88 | 7, 896 |

- **Row 1**: Latin with ü and ß (8 wide), hiragana and Han (16 wide) on one line, 120 wide, the
  most AC-12 allows.
- **Row 2**: the tab U+0009 draws Unifont's 16-wide picture of it (a dashed box with `HT`); the
  lone combining acute U+0301 draws in its own 8-wide cell, at the cell's top, over nothing; the
  emoji U+1F600 draws nothing and advances 16. The brackets around each mark the cells' extent, so
  the empty 16 columns between the third pair are the emoji's advance.
- **Row 3**: Unscii-8's 8 by 8 cells occupy rows 0 to 7 of the row's layer; the marker is 8 high.
  The arrow is U+2192, the box drawing U+2554, U+2550 and U+2557.
- **Row 4**: Spleen 8x16 has ü and ß but no kana or Han, so those four draw nothing and advance 8
  each: the same text is 88 wide instead of 120.

## conf-scroll (scene, captured ticks 0, 1, 2, 3, 59, 60, 61, 90, 119, 600)

Three placements of `conf-motion`, z 0, opacity 255:

| Placement | x, y | Layer | Seed | Config |
|---|---|---|---|---|
| `line` | 0, 0 | 128 × 18 | 1 | `{"text":"Grüße, 東京 12:34","content":[160,18],"scroll":[-30,0]}` |
| `tall` | 0, 22 | 60 × 42 | 2 | `{"text":"上り 7","content":[60,64],"scroll":[0,-7]}` |
| `both` | 68, 22 | 60 × 42 | 3 | `{"text":"↘ ↖","scroll":[20,10],"scroll_at_60":[-20,-10]}` |

- `line` is the Unifont line of AC-12, 136 wide, in a content 160 wide: wider than its 128-column
  layer, moving left at 30 a second. After the text's end (content x 139) come 19 columns of navy
  (140 to 158), then the right border (159), which meets the next copy's left border (0).
- `tall` has a content 64 high in a layer 42 high, moving up at 7 a second.
- `both` has a content of its layer's size (no `content` key), moving right and down at (20, 10)
  and reversed on both axes by the update at tick 60.
- Rows 18 to 21 and columns 60 to 67 of rows 22 to 63 are black: no layer covers them.

The content's position (px, py) at each captured tick, by AC-5:

| Tick | `line` | `tall` | `both` |
|---|---|---|---|
| 0 (`start`) | (0, 0) | (0, 0) | (0, 0) |
| 1 | (0, 0) | (0, 0) | (0, 0) |
| 2 | (159, 0) | (0, 0) | (0, 0) |
| 3 | (159, 0) | (0, 0) | (1, 0) |
| 59 | (131, 0) | (0, 58) | (19, 9) |
| 60 | (130, 0) | (0, 57) | (20, 10) |
| 61 | (130, 0) | (0, 57) | (20, 10) |
| 90 (`moving`) | (115, 0) | (0, 54) | (10, 5) |
| 119 | (101, 0) | (0, 51) | (1, 1) |
| 600 (`wrapped`) | (20, 0) | (0, 58) | (20, 4) |

## conf-fade (scene, captured ticks 0, 1, 22, 44, 45, 59, 60, 61, 75, 89, 90)

The asset `spike-image` of spec 107 (`spike-image.rgb`, 128 × 64, 1 frame), and four placements:

| Placement | Module | x, y | Layer | z | Opacity | Seed | Config |
|---|---|---|---|---|---|---|---|
| `image` | `spike-image` | 0, 0 | 128 × 64 | 0 | 255 | 1 | `{}` |
| `out-in` | `conf-motion` | 0, 0 | 128 × 18 | 1 | 255 | 2 | `{"text":"out 45, in 30","fade":[[0,45]],"fade_at_60":[[255,30]]}` |
| `in` | `conf-motion` | 0, 23 | 128 × 18 | 1 | 128 | 3 | `{"text":"in 90 at 128","fade":[[0,0],[255,90]]}` |
| `scrolling` | `conf-motion` | 0, 46 | 128 × 18 | 1 | 255 | 4 | `{"text":"Grüße, 東京 12:34","content":[160,18],"scroll":[-30,0],"fade":[[0,90]]}` |

- `image` is spec 107's module, unchanged and stating 0.1, at 30 Hz, so the ground moves under the
  fades. The scene's `abi` is `"0.2"`, the highest its modules state (AC-10).
- Rows 18 to 22 and 41 to 45 show the image alone, between the three bands.
- `out-in` is AC-12's fade out in 45 ticks and back in 30 from tick 60; `in` the fade in from level
  0 at opacity 128; `scrolling` the fade of a scrolling layer (the `line` of `conf-scroll`, fading
  out over 90 ticks).

The level and `o = (opacity × level + 127) / 255` at each captured tick, by AC-6 and AC-7 (the
division of AC-6 truncates toward zero, as AC-6's own example of 250 at tick 1 needs):

| Tick | `out-in` level, o | `in` level, o | `scrolling` level, o, position |
|---|---|---|---|
| 0 | 255, 255 | 0, 0 | 255, 255, (0, 0) |
| 1 | 250, 250 | 2, 1 | 253, 253, (0, 0) |
| 22 (`half`) | 131, 131 | 62, 31 | 193, 193, (149, 0) |
| 44 | 6, 6 | 124, 62 | 131, 131, (138, 0) |
| 45 (`gone`) | 0, 0 | 127, 64 | 128, 128, (138, 0) |
| 59 | 0, 0 | 167, 84 | 88, 88, (131, 0) |
| 60 | 0, 0 | 170, 85 | 85, 85, (130, 0) |
| 61 | 8, 8 | 172, 86 | 83, 83, (130, 0) |
| 75 | 127, 127 | 212, 106 | 43, 43, (123, 0) |
| 89 | 246, 246 | 252, 126 | 3, 3, (116, 0) |
| 90 | 255, 255 | 255, 128 | 0, 0, (115, 0) |

## The scene files

The stories print each scene file as the implementation writes it under `sdk/conformance/scenes/`
(`sceneJson` in `conf-pixels.ts`): `abi` `"0.2"`, panel 128 by 64, `start_unix_ms` 1798757998000
and `utc_offset_s` 3600 as spec 107's scenes, the ticks of AC-12, and the placements above in the
order given. A string's tab is written `\t`; the combining acute and the emoji are written as
`\u` escapes so that a reader sees them.

## How the stories make their pixels

- `conf-glyphs.ts`: the glyphs these stories draw, taken from `unifont-18.0.02.bdf.gz`,
  `unscii-8.hex` (commit `257b4dfe`) and `sdk/conformance/fonts/spleen-8x16.bdf`, with their notices
  (the Unifont copyright line and the SIL Open Font License 1.1, Unscii's public-domain statement,
  Spleen's BSD notice).
- `conf-pixels.ts`: the design constants above and a small model of the draw calls, of AC-4's
  content, AC-5's scroll, AC-6's fade and AC-7's composition, and of running a scene (spec 107's
  rule for when an update is due).
- `conf-kit.tsx` and `conf-motion-parts.tsx`: the page and the shared tables.
- **Page.** A frame is 320 CSS pixels wide on mobile, 768 on tablet and 1024 on desktop, always a
  whole number of device pixels per LED. The grey one-pixel outline around a frame marks its edge
  and is not part of it.
