# ABI 0.3 conformance scenes design: cells, positions, colours and value bytes (spec 374)

The three screens of spec 374 section 6, as Storybook stories in this directory, each rendered at
mobile (390 × 844), tablet (820 × 1180) and desktop (1440 × 900) by spec 029's renderer. Each
screen shows the 128 by 64 panel of one scene of AC-14 as raw pixels, one flat square per LED,
enlarged, on black, with no emulated LED look, and under it the tables of what is drawn where, the
scene file and the scene's `log.json`. Tokens are in `tokens.html`; the form follows spec 347's
`design/flow.md`.

This file is the binding part of the design: **the implementation takes every config, cell,
position, colour and value byte below.** Positions are layer pixels (origin top-left, x right, y
down); colours are `0xRRGGBBAA`. The glyphs in the stories are the real ones (`conf-glyphs.ts`, the
printable ASCII of the two Spleen files under `sdk/conformance/fonts/`), so a story's frame should
equal the golden frame of the same scene and tick. Where `conf-pixels.ts` and `docs/widget-abi.md`
differ on a pixel or a result, the document wins and the configs, cells, positions and colours stay
as designed.

## Screens and their stories

| Screen | Stories | What each frame is |
|---|---|---|
| `conf-store-full` | Default, Results | `results`: tick 0 of scene `conf-store-full`, two placements side by side |
| `conf-store-oversize` | Default, Results | `results`: tick 0 of scene `conf-store-oversize`, one placement |
| `conf-log-flood` | Default (all three states), Burst, Dropping, Later | `burst`: tick 3, 16 taken and 0 dropped. `dropping`: tick 59, 16 and 224. `later`: tick 600, 26 and 2378. The lower placement shows 7 in each |

## Flow and interaction

There is none. The spec names no transition between the screens: they are three independent scenes
of two test modules that take no input. Nothing on a screen is a control, so there are no tap
targets. `conf-log-flood` changes over time only by the module's own counting below; the two store
scenes do not change after tick 0.

## Colours

One rule on all three screens: **cyan is what the host accepted, amber is what it refused, white is
text that is no result.**

| Colour | Value | Used for | Contrast on black |
|---|---|---|---|
| cyan | `0x4FD8FFFF` | `conf-store`: a result of 0 or more, and a fill's count. `conf-log`: the number of lines taken | 12.6 to 1 |
| amber | `0xFFB000FF` | `conf-store`: a negative result. `conf-log`: the number of lines dropped | 11.5 to 1 |
| white | `0xFFFFFFFF` | `conf-store`: the bytes a get copied. `conf-log`: the labels | 21.0 to 1 |

A layer is otherwise transparent (`0x00000000`). The three are spec 347's cyan, amber and white. A
reader tells a negative result from the others twice over: by its colour (a blue against a yellow,
which also holds for a reader who does not tell red from green) and by its minus sign.

## The module conf-store (rate 0, states 0.3)

Config: `ops`, an array of objects, carried out in order in `pn_init`. `pn_update` draws nothing.

| Op | Members | What it does | What it draws |
|---|---|---|---|
| `set` | `key`; and `text`, or `len` and `byte` | `kv_set` of the key with the UTF-8 bytes of `text`, or with `len` bytes that are all `byte` | the result |
| `get` | `key`, `cap` | `kv_get` of the key into a buffer of `cap` bytes | the result, then the copied bytes as text when there is at least one |
| `delete` | `key` | `kv_delete` of the key | the result |
| `fill` | `count` | `kv_set` of the keys `k00`, `k01` and so on (`k` and the index in decimal, at least two digits), `count` of them, each with a value of 0 bytes | how many returned 0 |

`len` is 0 to 2048, `byte` 0 to 255, `cap` 0 to 1024 and `count` 0 to 100; a `set` with `text`
ignores `len` and `byte`. A key goes to the host as the config has it, the empty string included.
The bytes a get copied are its first `min(cap, result)` when the result is 0 or more.

What is drawn, all with `draw_text` in font 1 (Spleen 5x8):

| # | Element | Text | Position | Colour |
|---|---|---|---|---|
| 1 | A result of 0 or more, or a fill's count | the `i32` in decimal | the cell's top-left | `0x4FD8FFFF` cyan |
| 2 | A negative result | the `i32` in decimal with `-` (U+002D) before it | the cell's top-left | `0xFFB000FF` amber |
| 3 | The bytes a get copied | the bytes as they are | the top-left of the cell after the number's | `0xFFFFFFFF` white |

**The grid.** A cell is 24 wide and 10 high. Cell (column c, row r) has its top-left at layer pixel
(24 × c, 10 × r). A layer has `C = floor(width / 24)` columns (at least 1) and as many rows as are
needed; what falls outside the layer is not drawn, as for any draw call. The module keeps a cursor,
at first column 0 of row 0, and for each op:

1. It makes the call or calls. For a get that copied bytes it takes `w = text_width(1, bytes)` and
   the text's cells `n = min(C, ceil(w / 24))`; otherwise `n` is 0.
2. When the cursor is not in column 0 and `1 + n` cells do not remain in its row, the cursor moves
   to column 0 of the next row.
3. It draws the number in the cursor's cell, and the cursor moves one cell on.
4. With a text: when the cursor is not in column 0 and `n` cells do not remain in its row (a text
   that needs the whole row), the cursor moves to column 0 of the next row. It draws the text in
   the cursor's cell, and the cursor moves `n` cells on.

A cursor that is past the last column moves to column 0 of the next row at step 2 of the next op.

Decisions behind the numbers:

- **A cell of 24 by 10.** The longest number in the scenes is `1024`, four characters of 5: 20
  columns, so 4 dark columns part it from the next cell. Font 1 is 8 high, so 2 dark rows part the
  rows of the grid. Six rows fit in 64.
- **A number and its text on one row.** `9` and `pane` read as one answer, so they are not parted
  by a row's end when a row can hold both. The value `from the prior run` is 90 columns, four
  cells, which is a whole row of its layer: it stands alone in the row under its `18`.
- **Numbers start at the cell's left edge**, so a negative number's minus sign is the first thing
  in its cell.
- **A fill draws one number**, its count, as a result of 0 or more: 64 results would not fit and
  one refused set among them shows as a count under 64.
- **No frame, rule or label.** The layer holds only what the calls returned, so a pixel that
  differs between two hosts is a result that differs.

## conf-store-full (scene, captured tick 0)

Two placements of `conf-store`, z 0, opacity 255:

| Placement | x, y | Layer | Grid | Seed | `store` |
|---|---|---|---|---|---|
| 0, `kept` | 0, 0 | 96 × 64 | 4 columns | 1 | `{"kept":"from the prior run"}` |
| 1, `empty` | 104, 0 | 24 × 64 | 1 column | 2 | `{}` |

Columns 96 to 103 are black: no layer covers them. Rows 50 to 63 of the first placement and 60 to
63 of the second hold nothing.

**Placement 0.** The store starts at 22 bytes (the key's 4 and the value's 18) and 1 entry.

| # | Op in the config | Result | Cell (column, row) and pixel | Store after: bytes, entries |
|---|---|---|---|---|
| 1 | `{"op":"get","key":"kept","cap":32}` | 18, and the text `from the prior run` | number (0, 0) at (0, 0); text (0, 1) at (0, 10), 4 cells | 22, 1 |
| 2 | `{"op":"set","key":"a","len":1024,"byte":97}` | 0 | (0, 2) at (0, 20) | 1047, 2 |
| 3 | `{"op":"set","key":"b","len":1024,"byte":98}` | 0 | (1, 2) at (24, 20) | 2072, 3 |
| 4 | `{"op":"set","key":"c","len":1024,"byte":99}` | 0 | (2, 2) at (48, 20) | 3097, 4 |
| 5 | `{"op":"set","key":"d","len":998,"byte":100}` | 0 | (3, 2) at (72, 20) | 4096, 5 (full) |
| 6 | `{"op":"set","key":"e","len":0,"byte":101}` | -4 | (0, 3) at (0, 30) | 4096, 5 |
| 7 | `{"op":"set","key":"d","len":999,"byte":100}` | -4 | (1, 3) at (24, 30) | 4096, 5 |
| 8 | `{"op":"get","key":"d","cap":0}` | 998, no text | (2, 3) at (48, 30) | 4096, 5 |
| 9 | `{"op":"set","key":"d","len":998,"byte":68}` | 0 | (3, 3) at (72, 30) | 4096, 5 |
| 10 | `{"op":"delete","key":"a"}` | 0 | (0, 4) at (0, 40) | 3071, 4 |
| 11 | `{"op":"delete","key":"a"}` | -1 | (1, 4) at (24, 40) | 3071, 4 |
| 12 | `{"op":"get","key":"a","cap":32}` | -1 | (2, 4) at (48, 40) | 3071, 4 |
| 13 | `{"op":"set","key":"e","len":1024,"byte":101}` | 0 | (3, 4) at (72, 40) | 4096, 5 |

The value bytes: each of `a`, `b`, `c`, `d` and `e` is filled with its key's own letter (`0x61` to
`0x65`), and op 9 sets `d` to 998 bytes of `0x44`, the capital.

**Placement 1.** The store starts empty.

| # | Op in the config | Result | Cell (column, row) and pixel | Store after: bytes, entries |
|---|---|---|---|---|
| 1 | `{"op":"get","key":"kept","cap":32}` | -1 | (0, 0) at (0, 0) | 0, 0 |
| 2 | `{"op":"fill","count":64}` | 64 | (0, 1) at (0, 10) | 192, 64 |
| 3 | `{"op":"set","key":"k64","len":0,"byte":107}` | -4 | (0, 2) at (0, 20) | 192, 64 |
| 4 | `{"op":"set","key":"k00","len":8,"byte":107}` | 0 | (0, 3) at (0, 30) | 200, 64 |
| 5 | `{"op":"delete","key":"k00"}` | 0 | (0, 4) at (0, 40) | 189, 63 |
| 6 | `{"op":"set","key":"k64","len":0,"byte":107}` | 0 | (0, 5) at (0, 50) | 192, 64 |

## conf-store-oversize (scene, captured tick 0)

One placement of `conf-store` at (0, 0), 128 × 64, z 0, opacity 255, seed 1, `store` `{}`: 5
columns, which use columns 0 to 119 of the layer. Rows 40 to 63 hold nothing.

The key of 32 bytes is `abcdefghijklmnopqrstuvwxyz012345`; the key of 33 bytes is that and `6`.

| # | Op in the config | Result | Cell (column, row) and pixel | Store after: bytes, entries |
|---|---|---|---|---|
| 1 | `{"op":"set","key":"v","len":1024,"byte":118}` | 0 | (0, 0) at (0, 0) | 1025, 1 |
| 2 | `{"op":"set","key":"v","len":1025,"byte":118}` | -3 | (1, 0) at (24, 0) | 1025, 1 |
| 3 | `{"op":"get","key":"v","cap":0}` | 1024, no text | (2, 0) at (48, 0) | 1025, 1 |
| 4 | `{"op":"set","key":"w","len":1025,"byte":119}` | -3 | (3, 0) at (72, 0) | 1025, 1 |
| 5 | `{"op":"get","key":"w","cap":32}` | -1 | (4, 0) at (96, 0) | 1025, 1 |
| 6 | `{"op":"set","key":"abcdefghijklmnopqrstuvwxyz012345","text":"x"}` | 0 | (0, 1) at (0, 10) | 1058, 2 |
| 7 | `{"op":"set","key":"abcdefghijklmnopqrstuvwxyz0123456","text":"x"}` | -2 | (1, 1) at (24, 10) | 1058, 2 |
| 8 | `{"op":"set","key":"a b","text":"x"}` | -2 | (2, 1) at (48, 10) | 1058, 2 |
| 9 | `{"op":"set","key":"é","text":"x"}` | -2 | (3, 1) at (72, 10) | 1058, 2 |
| 10 | `{"op":"set","key":"a b","len":1025,"byte":120}` | -2 | (4, 1) at (96, 10) | 1058, 2 |
| 11 | `{"op":"get","key":"abcdefghijklmnopqrstuvwxyz0123456","cap":32}` | -2 | (0, 2) at (0, 20) | 1058, 2 |
| 12 | `{"op":"set","key":"t","text":"panelator"}` | 0 | (1, 2) at (24, 20) | 1068, 3 |
| 13 | `{"op":"get","key":"t","cap":4}` | 9, and the text `pane` | number (2, 2) at (48, 20); text (3, 2) at (72, 20), 1 cell | 1068, 3 |
| 14 | `{"op":"get","key":"t","cap":32}` | 9, and the text `panelator` | number (0, 3) at (0, 30); text (1, 3) at (24, 30), 2 cells | 1068, 3 |
| 15 | `{"op":"set","key":"","text":"x"}` | -2 | (3, 3) at (72, 30) | 1068, 3 |

Cell (4, 2) is empty: op 14 needs three cells and one remained. The order is AC-14's.

## The module conf-log (rate 60, states 0.3)

Config: `{"burst": n}` or `{"probe": true}`; `probe` wins when both are given, and a config with
neither is `burst` 0. The module counts *taken*, the calls of `log::write` that returned `Ok`, and
*dropped*, those that returned `LogError::Dropped`.

What is drawn, all with `draw_text` in font 2 (Spleen 8x16):

| # | Element | Text | Position | Colour |
|---|---|---|---|---|
| 1 | Label of the lines taken | `taken` | (0, 0) | `0xFFFFFFFF` white |
| 2 | Lines taken | the count in decimal | (64, 0) | `0x4FD8FFFF` cyan |
| 3 | Label of the lines dropped, with `burst` only | `dropped` | (0, 16) | `0xFFFFFFFF` white |
| 4 | Lines dropped, with `burst` only | the count in decimal | (64, 16) | `0xFFB000FF` amber |

- **With `burst`**: `pn_init` writes and draws nothing. Every update calls `log::info` `burst`
  times with the text `<tick>.<i>` (the update's tick in decimal, a full stop, and `i` from 0 in
  decimal: `0.0`, `0.1`, `0.2`, `0.3`, `1.0`), then sets the whole layer transparent with
  `draw_fill(0x00000000)` and draws elements 1 to 4 in order.
- **With `probe`**: `pn_init` writes the seven lines below in order and draws elements 1 and 2.
  Its updates write and draw nothing.

| # | Call | Text handed to the SDK | The line the host takes |
|---|---|---|---|
| 1 | `log::info` | the empty string | level `info`, an empty text |
| 2 | `log::info` | `a`, a tab (`0x09`), `b`, a line feed (`0x0A`), `c` | `info`, `a b c` |
| 3 | `log::info` | `0123456789` 25 times, then `01234`, then `é`: 257 bytes | `info`, the first 255 bytes (the SDK's cut of AC-11) |
| 4 | `log::debug` | `debug` | `debug`, `debug` |
| 5 | `log::info` | `info` | `info`, `info` |
| 6 | `log::warn` | `warn` | `warn`, `warn` |
| 7 | `log::error` | `error` | `error`, `error` |

Decisions behind the numbers:

- **Font 2 and a label.** Two bare numbers do not say which is which; `taken` and `dropped` do, and
  at 16 rows a number reads from across a desk. `dropped` and a space are 64 columns, so both
  numbers start at column 64 and `2378` ends at column 95.
- **The dropped count is amber at 0 too.** The colour is the count's role, not its value, so the
  frame of tick 3 differs from that of tick 4 in the digit alone.
- **The probe draws the same first line.** Its `7` under the flood's numbers shows that the flood
  takes nothing from another placement's allowance.

## conf-log-flood (scene, captured ticks 0, 3, 4, 59, 60, 61, 600)

Two placements of `conf-log`, z 0, opacity 255, `store` `{}`:

| Placement | x, y | Layer | Seed | Config |
|---|---|---|---|---|
| 0, `burst` | 0, 0 | 128 × 32 | 1 | `{"burst":4}` |
| 1, `probe` | 0, 48 | 128 × 16 | 2 | `{"probe":true}` |

Rows 32 to 47 are black: no layer covers them. The numbers each frame shows, by AC-8:

| Tick | `burst`: taken | `burst`: dropped | `probe`: taken | Lines in the log so far |
|---|---|---|---|---|
| 0 | 4 | 0 | 7 | 11 |
| 3 (`burst`) | 16 | 0 | 7 | 23 |
| 4 | 16 | 4 | 7 | 23 |
| 59 (`dropping`) | 16 | 224 | 7 | 23 |
| 60 | 17 | 227 | 7 | 24 |
| 61 | 17 | 231 | 7 | 24 |
| 600 (`later`) | 26 | 2378 | 7 | 33 |

The scene's `log.json` has 33 lines, in the order the host took them:

| Lines | Tick | Placement | Level | Text |
|---|---|---|---|---|
| 1 to 7 | 0 | 1 | as the table of the probe's lines | as that table |
| 8 to 23 | 0, 1, 2, 3, four each | 0 | `info` | `0.0`, `0.1`, `0.2`, `0.3`, `1.0` and so on to `3.3` |
| 24 to 33 | 60, 120 and so on to 600, one each | 0 | `info` | `60.0`, `120.0` and so on to `600.0` |

The probe's lines come first because `pn_init` runs before the update of tick 0. At tick 60 and at
each later multiple of 60 the allowance gains 1 before the update, so the update's first call
(`i` 0) is taken and its other three return -1. The `log.json` of the two store scenes is
`{ "scene": "<name>", "lines": [] }`.

## The scene files

The stories print each scene file as the implementation writes it under `sdk/conformance/scenes/`
(`sceneJson` in `conf-pixels.ts`): `abi` `"0.3"`, panel 128 by 64, `start_unix_ms` 1798757998000
and `utc_offset_s` 3600 as the other scenes, `assets` `[]`, the ticks of AC-14, and the placements
above in the order given, each with its `store`. The order of an object's members in a scene file
carries no meaning: a module reads its config in the canonical form of the document's "Config",
with the members of each op in ascending order of their names (`{"cap":32,"key":"kept","op":"get"}`).

## How the stories make their pixels

- `conf-glyphs.ts`: the printable ASCII of `sdk/conformance/fonts/spleen-5x8.bdf` (font 1) and
  `spleen-8x16.bdf` (font 2), Spleen 2.3.0, with its BSD notice.
- `conf-pixels.ts`: the design constants above and a small model of the store (AC-2 to AC-5), of
  the log and its allowance (AC-7, AC-8), of the SDK's cut (AC-11), of the two modules and of
  running a scene. It gives the numbers of AC-8's table and of AC-14.
- `conf-kit.tsx` and `conf-store-parts.tsx`: the page (spec 347's kit with this spec's heading)
  and the tables the two store screens share.
- **Page.** A frame is 320 CSS pixels wide on mobile, 768 on tablet and 1024 on desktop, always a
  whole number of device pixels per LED. The grey one-pixel outline around a frame marks its edge
  and is not part of it.
