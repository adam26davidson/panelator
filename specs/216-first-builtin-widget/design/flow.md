# The clock's design: placement rule, colours and notes (spec 216)

The two screens of spec 216 section 7, as Storybook stories in this directory, each rendered at
mobile (390 × 844), tablet (820 × 1180) and desktop (1440 × 900) by spec 029's renderer. Each
screen shows a layer as raw pixels, one flat square per LED, enlarged, with no emulated LED look:
once on a black panel and once over a busy image (the pattern of spec 107's `spike-image` asset).
Tokens are in `tokens.html`; the pixel model the stories draw with is `clock-pixels.ts`.

This file is the binding part of the design: **the implementation takes the placement rule, the
draw order and every colour below.** Positions are layer pixels (origin top-left, x right, y
down); colours are `0xRRGGBBAA`. What the clock shows at a given size (which font, which parts)
is AC-3's and is not restated here.

## Screens and their stories

| Screen | Stories | What each frame is |
|---|---|---|
| `clock-default` | Default (the state `default`), TwelveHour, TwelveHourSeconds | The 64 by 32 layer. `default`: config `{}`, `23:59:58` in font 2 over `2026-12-31`. `twelve-hour`: `11:59 PM` in font 2 over `12/31/2026`. `twelve-hour-seconds`: `11:59:58 PM` in font 1 over `31.12.2026` |
| `clock-minimum` | Default (both states), Minimum, OneLine | `minimum`: the 25 by 8 layer, `23:59`. `one-line`: a 40 by 8 layer, `23:59:58`. Both with config `{}` |

Every frame is the instant 2026-12-31T22:59:58Z at offset 3600, tick 0 of the scenes of AC-12:
`default` and `minimum` are the scenes `clock-default` and `clock-minimum`, `twelve-hour` and
`twelve-hour-seconds` are the first two placements of `clock-formats`. A story's on-black frame
can be laid beside the golden frame.

## Flow and interaction

There is none. The spec names no transition between the screens: they are frames of one widget
that takes no input (events are not in ABI 0.1). Nothing on a screen is a control, so there are
no tap targets. The clock's only change over time is its texts (AC-8).

## What a draw draws

A draw makes these calls, in this order. `W` and `H` are the layer's size; `bx`, `by`, `bw`,
`bh`, `gap` and the lines' positions are the placement rule's, below.

| # | Element | Call | Position | Colour |
|---|---|---|---|---|
| 1 | Clear | `draw_fill` | the whole layer | `0x00000000` transparent |
| 2 | Ground | `draw_rect`, filled | x `bx − 1`, y `by − 1`, `bw + 1` wide, `bh + 2` high | `0x000000FF` black |
| 3 | Time | `draw_text`, once, in the font AC-3 chooses | first cell at (`tx`, `by`) | `0xFFFFFFFF` white |
| 4 | Date, when AC-3 shows it | `draw_text`, once, font 1 | first cell at (`dx`, `by` + the time's cell height + `gap`) | `0xFFB000FF` amber |

That is four draw calls, two of them `draw_text` (three and one without the date). The ground is
passed as written, also where it reaches past the layer; the host clips it. The time is one
string, the `AM` or `PM` marker and its space included, so the marker is white. Nothing else is
drawn: no separator, no seconds bar, no blinking colon, nothing that depends on the instant other
than the two texts.

## Where the block sits

The block is the time line's cells and, when the date is shown, the date line's cells below
them. With `cw` and `ch` the cell width and height of the time's font (8 and 16 for font 2, 5 and
8 for font 1), `n` the number of characters of the time text, and `/` integer division that
rounds down (every dividend below is 0 or more wherever a block fits):

- `tw = n × cw`, the time line's width. The date line is always 50 wide and 8 high.
- **The gap** between the two lines: `gap = 0` when the time is in font 2; when the time is in
  font 1 and the date is shown, `gap = min(2, H − 16)`. Without the date there is no gap.
- **The block's size**: `bw = max(tw, 50)` with the date and `tw` without it;
  `bh = ch + gap + 8` with the date and `ch` without it.
- **Spare width** goes half to each side, and an odd pixel goes to the left:
  `bx = max(0, (W − bw + 1) / 2)`.
- **Spare height** goes half above and half below, and an odd row goes below:
  `by = max(0, (H − bh) / 2)`.
- **Each line is centred in the block** by the same rule as the block in the layer:
  `tx = bx + (bw − tw + 1) / 2` and `dx = bx + (bw − 50 + 1) / 2`. The wider line starts at `bx`.
- **The ground** is the rectangle from (`bx − 1`, `by − 1`), `bw + 1` wide and `bh + 2` high: one
  pixel of black left of the block's first column, above its first row and below its last row,
  and, on the right, the last column of the block's cells, which no glyph of the clock inks.

The `max(0, …)` only matters in a layer smaller than 25 by 8, where nothing fits and AC-3 has
`HH:MM` drawn in font 1: the block then starts at (0, 0) and the layer clips its right and bottom,
so the hours are what stays visible. Compute `(W − bw + 1) / 2` so that a negative value does not
wrap or round the other way: the result that is used is never below 0.

The rule applied, with the ground as the host clips it:

| Config | Layer | Time | Block (`bx`, `by`, `bw` × `bh`) | Time at | Date at | Ground on the layer |
|---|---|---|---|---|---|---|
| `{}` | 64 × 32 | font 2, 8 characters | 0, 4, 64 × 24 | (0, 4) | (7, 20) | x 0, y 3, 64 × 26 |
| 12-hour without seconds | 64 × 32 | font 2, 8 characters | 0, 4, 64 × 24 | (0, 4) | (7, 20) | x 0, y 3, 64 × 26 |
| 12-hour with seconds | 64 × 32 | font 1, 11 characters | 5, 7, 55 × 18, gap 2 | (5, 7) | (8, 17) | x 4, y 6, 56 × 20 |
| `{}` | 64 × 24 | font 2, 8 characters | 0, 0, 64 × 24 | (0, 0) | (7, 16) | the whole layer |
| `{}` | 64 × 16 | font 1, 8 characters | 7, 0, 50 × 16, gap 0 | (12, 0) | (7, 8) | x 6, y 0, 51 × 16 |
| `{}` | 64 × 18 | font 1, 8 characters | 7, 0, 50 × 18, gap 2 | (12, 0) | (7, 10) | x 6, y 0, 51 × 18 |
| `{}` | 65 × 17 | font 1, 8 characters | 8, 0, 50 × 17, gap 1 | (13, 0) | (8, 9) | x 7, y 0, 51 × 17 |
| `{}` | 25 × 8 | font 1, 5 characters | 0, 0, 25 × 8 | (0, 0) | none | the whole layer |
| `{}` | 40 × 8 | font 1, 8 characters | 0, 0, 40 × 8 | (0, 0) | none | the whole layer |
| 12-hour, no date | 88 × 16 | font 2, 11 characters | 0, 0, 88 × 16 | (0, 0) | none | the whole layer |
| no seconds, no date | 40 × 16 | font 2, 5 characters | 0, 0, 40 × 16 | (0, 0) | none | the whole layer |
| no seconds | 50 × 24 | font 2, 5 characters | 0, 0, 50 × 24 | (5, 0) | (0, 16) | the whole layer |
| `{}` | 128 × 32 | font 2, 8 characters | 32, 4, 64 × 24 | (32, 4) | (39, 20) | x 31, y 3, 65 × 26 |
| 12-hour with seconds | 128 × 32 | font 2, 11 characters | 20, 4, 88 × 24 | (20, 4) | (39, 20) | x 19, y 3, 89 × 26 |
| `{}` | 20 × 6 (nothing fits) | font 1, 5 characters | 0, 0, 25 × 8 | (0, 0) | none | the whole layer |

The rows hold every placement of the scenes `clock-default`, `clock-minimum` and `clock-formats`
(AC-12) but the 40 × 8 one without the date, which is as the `{}` row of that size. The six
placements of `clock-zones` are 64 × 16 with the default format: the `{}` row of that size.

## Update

`pn_init` and every `pn_update` in which a shown text differs from the one last drawn make the
whole draw above, all its calls; an update in which no shown text differs makes no call (AC-8).
The placement is computed once, in `pn_init`: it depends only on the config and the layer's size,
because no text changes its width with the instant (AC-2).

## Decisions behind the numbers

- **A ground, not an outline.** The clock is readable over an image because both texts lie on an
  opaque black rectangle. The other way, the spike clock's, draws each text four more times in
  black, moved by one pixel: ten `draw_text` calls a draw, the bound of spec section 7, of up to
  eleven characters each where the spike's had eight and ten. The spike clock's call is the
  longest of the three spike widgets on the board, 3.7 to 4.2 ms against a budget of 5.5 ms
  (`sdk/widget-budget.md`). The ground costs one filled rectangle and leaves two `draw_text`
  calls. It also reads better: an outline leaves the image showing
  inside the digits of font 2 and between the lines, which at 5 by 8 is noise beside one-pixel
  strokes, while on the ground the time has 21 to 1 and the date 11.5 to 1 over any image.
- **The ground hugs the block; the rest of the layer stays transparent.** A user who gives the
  clock a larger layer than its block, to place it over an image widget, keeps the image around
  the clock. A ground that filled the layer would make the layer's size a black box's size.
- **The ground is opaque.** A half-transparent ground would let a bright image through under the
  texts and is the dearest kind of layer for the board to compose (`sdk/widget-budget.md`, "an
  opaque layer is copied, the cheapest"). A user who wants the image to show through sets the
  placement's opacity.
- **One pixel of ground round the ink, clipped at an exact fit.** Font 1's digits ink rows 1 to 6
  and columns 0 to 3 of their cell, font 2's rows 2 to 11 and columns 0 to 6, so inside the block
  every glyph already has black above, below and to its right. The ground adds the missing column
  on the left and a row above and below (the `/` of the `mdy` date inks its cell's rows 0 to 7).
  At an exact fit (25 by 8, 40 by 8, 64 by 24) those pixels fall outside the layer and are not
  needed: the ground is then the whole layer, and the text is read against the layer's own black,
  whatever lies beside the layer.
- **Centred, the odd pixel to the left.** A clock is the one thing in its layer, and centring
  keeps it balanced at every size the manifest allows, up to 128 by 32. The ink of a line ends
  one column before its cells do, so putting the odd spare pixel on the left centres the ink
  exactly; with an even spare width the ink sits half a pixel left of centre, the least there
  can be.
- **The date centred under the time.** With the default config at 64 by 32 the time is 64 wide
  and the date 50; centred, the date's ink has 7 columns free on the left and 8 on the right.
- **The gap.** Under a font 2 time the cells give five empty rows between the time's ink and the
  date's, enough at any height. Two lines of font 1 have two; where the layer is higher than 16
  the gap adds up to two more, so the lines read as two lines and not as one paragraph.
- **White time, amber date.** The time is what a clock is for and takes the brightest colour.
  The date is second: where both lines are in font 1 (64 by 16, or 12-hour time with seconds at
  64 by 32) size no longer tells them apart, and the colour does. A hue holds up better than a
  grey on a panel run at low brightness, where a dim white loses its steps. White, amber and
  black are the values of spec 107's spike widgets, so the built-in widgets share one palette.
- **The marker in the time's colour and string.** One call draws the whole time, and its width
  is the one AC-3 measures.
- **No decoration.** The spike clock's separator, seconds bar and seconds circle are not carried
  over: they need a fixed 64 by 32 layout, change every second where a clock without seconds
  must draw once a minute (AC-8), and spec section 7 allows nothing that depends on the instant
  but the texts.

## The bounds of spec section 7

- Only fonts 1 and 2 and three draw calls of ABI 0.1's import table: `draw_fill`, `draw_rect`,
  `draw_text`.
- At the exact fits every cell of the block is inside the layer and the text is read without the
  ground's margin (above).
- Readable on black and over an image by the ground, with two `draw_text` calls a draw, of the
  ten allowed.
- No animation, and nothing that changes other than the texts.

## What the stories approximate

Nothing in the pixels: the glyph rows in `clock-pixels.ts` are copied from the BDF files in
`sdk/conformance/fonts/`, and the stories compose with the ABI's integer formula. The dashed
line round the layer, the grey line round what is shown, and the 4 LEDs of surrounding panel
are marks of the design sheet and are not drawn by the widget. Where a story's frame and
`docs/widget-abi.md` differ on a pixel, the document wins.
