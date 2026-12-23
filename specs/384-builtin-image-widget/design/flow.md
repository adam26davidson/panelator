# The image widget's design: the no-image rule, colours and notes (spec 384)

The two screens of spec 384 section 7, as Storybook stories in this directory, each rendered at
mobile (390 × 844), tablet (820 × 1180) and desktop (1440 × 900) by spec 029's renderer. Each
screen shows a layer as raw pixels, one flat square per LED, enlarged, with no emulated LED look:
once on a black panel and once over a busy image (the pattern of spec 107's `spike-image` asset).
This is the raw-pixel layer view of spec 216's design
(`specs/216-first-builtin-widget/design/`); its pixel model, `clock-pixels.ts`, is imported and
not copied. Tokens are in `tokens.html`; what this design adds to the model is `image-pixels.ts`,
and the page markup is `image-kit.tsx`.

This file is the binding part of the design: **the implementation takes the rule for the no-image
state, its draw order and every colour below.** Positions are layer pixels (origin top-left, x
right, y down); colours are `0xRRGGBBAA`. What a still and a gif show is the spec's (AC-2, AC-3)
and is not restated here.

## Screens and their stories

| Screen | Stories | What each frame is |
|---|---|---|
| `image-default` | Default (the three states), Still, Gif, NoImage | The 64 by 32 layer. `still`: AC-8's `image-still-64x32.rgb`. `gif`: the three frames of `image-gif-64x32.rgb`, side by side and in order: frame 0 (ticks 0, 5 and 24), frame 1 (ticks 6 and 17), frame 2 (tick 18). `no-image`: the large mark at (24, 10) |
| `image-minimum` | Default (the three states), Still, Gif, NoImage | The 8 by 8 layer. `still`: `image-still-8x8.rgb`. `gif`: frames 0 (ticks 0 and 6), 1 (tick 2) and 3 (tick 4) of `image-gif-8x8.rgb`. `no-image`: the small mark, which fills the layer |

The ticks are those the scenes `image-default` and `image-minimum` capture (AC-9), so a story's
on-black frame can be laid beside the placement's part of the golden frame. In the `gif` state
the three frames stand in one row at every viewport. At mobile width a 64 by 32 frame in that row
is one CSS pixel to the LED, so the same frames follow below the row, in order, at four.

## Flow and interaction

There is no flow between the screens: they are the same widget at two sizes. The widget takes no
input (events are not in ABI 0.1), nothing on a screen is a control, and there are no tap
targets. The states follow from what the host gives the placement, as spec section 7 says:

| From | To | When |
|---|---|---|
| (the placement starts) | `no-image` | the config has no image the widget can read (AC-1): no config, a value before the picker has one, an `ImageAsset` no host resolved |
| (the placement starts) | `still` or `gif` | the config names frames and `draw_image` returns 0: frame 0 is drawn in `pn_init` |
| `still` or `gif` | `no-image` | a `draw_image` call returns another value than 0 (the asset was deleted, or the board could not store the frames): the no-image state is drawn in the frame's place (AC-4) |
| `no-image` | `gif` | a later frame's `draw_image` returns 0: the frame is the layer's size and replaces every pixel of the mark |
| `gif` | `gif` | a tick whose frame (AC-2) differs from the one last drawn: one `draw_image` |

A new config (the user picks an image, changes its fit or resizes the placement) reaches the
widget as a new instance, which starts at the first two rows.

## What the widget draws

**A still, or a frame of a gif**: the one call `draw_image(name, f, 0, 0)`. The frames are the
layer's size, so the picture reaches the layer's edge on every side. The widget draws nothing
over it and nothing around it: no border, no ground, no badge that marks a gif, no progress or
loading mark, no caption. The fit's padding, where the user chose `contain`, is part of the
frames the backend made and not the widget's.

**The no-image state** of a `W` by `H` layer is these calls, in this order. `/` is integer
division; every dividend is 0 or more.

1. **Which mark.** When `W ≥ 18` and `H ≥ 14`, the large mark, 16 wide and 12 high. Otherwise,
   when `W ≥ 8` and `H ≥ 8`, the small mark, 8 wide and 8 high. Otherwise no mark: the widget
   makes call 1 of the table alone and the layer is wholly transparent. The manifest's minimum
   size is 8 by 8, so every size a user can give the widget shows a mark; the last case is there
   so that the rule is defined for every layer the ABI allows.
2. **Where it sits.** With `mw` and `mh` the mark's width and height: `mx = (W − mw) / 2` and
   `my = (H − mh) / 2`. The mark is centred, and an odd spare pixel goes to the right and below.
3. **The calls.**

| # | Element | Call | Large mark (16 × 12) | Small mark (8 × 8) | Colour |
|---|---|---|---|---|---|
| 1 | Clear | `draw_fill` | the whole layer | the whole layer | `0x00000000` transparent |
| 2 | Ground | `draw_rect`, filled | x `mx − 1`, y `my − 1`, 18 × 14 | x `mx − 1`, y `my − 1`, 10 × 10 | `0x000000FF` black |
| 3 | Frame | `draw_rect`, not filled | x `mx`, y `my`, 16 × 12 | x `mx`, y `my`, 8 × 8 | `0xFFFFFFFF` white |
| 4 | Peak line 1 | `draw_line` | (`mx + 1`, `my + 10`) to (`mx + 5`, `my + 6`) | (`mx + 1`, `my + 6`) to (`mx + 3`, `my + 4`) | `0xFFFFFFFF` white |
| 5 | Peak line 2 | `draw_line` | (`mx + 5`, `my + 6`) to (`mx + 8`, `my + 9`) | (`mx + 3`, `my + 4`) to (`mx + 5`, `my + 6`) | `0xFFFFFFFF` white |
| 6 | Peak line 3 | `draw_line` | (`mx + 8`, `my + 9`) to (`mx + 10`, `my + 7`) | none | `0xFFFFFFFF` white |
| 7 | Peak line 4 | `draw_line` | (`mx + 10`, `my + 7`) to (`mx + 13`, `my + 10`) | none | `0xFFFFFFFF` white |
| 8 | Sun | large: `draw_rect`, filled; small: `draw_pixel` | x `mx + 11`, y `my + 2`, 2 × 2 | (`mx + 5`, `my + 2`) | `0xFFB000FF` amber |

That is eight draw calls for the large mark and six for the small, none of them `draw_text`. The
ground is passed as written, also where it reaches past the layer; the host clips it. The result,
with `#` white, `o` amber, `.` the black ground and the layer's other pixels transparent:

```
large, in an 18 by 14 layer        small, in a 10 by 10 layer     small, in an 8 by 8 layer
..................                 ..........                     ########
.################.                 .########.                     #......#
.#..............#.                 .#......#.                     #....o.#
.#..........oo..#.                 .#....o.#.                     #......#
.#..........oo..#.                 .#......#.                     #..#...#
.#..............#.                 .#..#...#.                     #.#.#..#
.#..............#.                 .#.#.#..#.                     ##...#.#
.#....#.........#.                 .##...#.#.                     ########
.#...#.#...#....#.                 .########.
.#..#...#.#.#...#.                 ..........
.#.#.....#...#..#.
.##...........#.#.
.################.
..................
```

The rule applied, with the ground as the host clips it:

| Layer | Mark | Mark at (`mx`, `my`) | Ground on the layer | Draw calls |
|---|---|---|---|---|
| 64 × 32 (the default) | large | (24, 10) | x 23, y 9, 18 × 14 | 8 |
| 8 × 8 (the minimum) | small | (0, 0) | the whole layer | 6 |
| 128 × 64 | large | (56, 26) | x 55, y 25, 18 × 14 | 8 |
| 18 × 14 | large | (1, 1) | the whole layer | 8 |
| 17 × 14 | small | (4, 3) | x 3, y 2, 10 × 10 | 6 |
| 18 × 13 | small | (5, 2) | x 4, y 1, 10 × 10 | 6 |
| 32 × 8 | small | (12, 0) | x 11, y 0, 10 × 8 | 6 |
| 8 × 32 | small | (0, 12) | x 0, y 11, 8 × 10 | 6 |
| 9 × 9 | small | (0, 0) | the whole layer | 6 |
| 4096 × 4096 (the maximum) | large | (2040, 2042) | x 2039, y 2041, 18 × 14 | 8 |
| 7 × 8 (under the manifest's minimum) | none | | none: wholly transparent | 1 |

The first two rows are the no-image placements of the scenes `image-default` and `image-minimum`
(AC-9): both placements of a scene are the same size and so show the same pixels, whatever made
the widget have no image.

## Update

The no-image state is computed from the layer's size alone, once. It is drawn in `pn_init` when
the widget has no image, and in the place of any `draw_image` call that returns another value
than 0, all its calls each time; the clear removes whatever frame the layer held. It is the same
at every tick: nothing in it blinks, moves or counts.

## Decisions behind the mark

- **A picture, not a word and not a cross.** The mark is the sign for an image that every file
  browser and editor uses: a frame, two peaks and a sun. It says which widget this is and that
  it is waiting for its picture. A word needs a font and a language and does not fit 8 by 8
  (spec section 7 rules text out there). A cross over the whole layer reads as a fault, and it
  is what the state is not: most of the time it is a placement the user has just added.
- **One state for all three causes.** No config, a deleted asset and frames the board could not
  store draw the same pixels. The widget is not told the cause (a missing asset is
  `draw_image` returning -1, whatever made it missing), and the web app is where the user
  learns why and puts it right; the panel only has to show that this placement has no picture.
- **Transparent around the mark.** A placement without an image hides nothing under it, as the
  clock's layer hides nothing outside its ground (spec 216's design). A user who lays an empty
  image widget over another widget while arranging a screen still sees that widget. The layer's
  extent is the editor's to show, with the outline it draws round every placement (spec 230's design), and
  on a panel an outline of the whole layer would be a lit rectangle round nothing.
- **A ground, and only as large as the mark.** One pixel of opaque black round the mark keeps
  its white lines readable over any image, by the clock's reasoning: an opaque ground is the
  cheapest layer for the board to compose and gives the white 21 to 1 over anything.
- **Two sizes, chosen by the layer.** At 8 by 8 a mark has to be 8 by 8 to be a picture at all,
  and it then fills the layer: the whole layer is opaque, a white frame on black, which is also
  what tells it from a black picture at that size. In a 64 by 32 layer an 8 by 8 mark is small
  and its peaks are five pixels; the 16 by 12 mark has the proportions of a picture and two
  peaks. The large mark is used from 18 by 14, the smallest layer that holds it with its ground
  whole, so no layer shows the large mark cut or without its margin. There is no third size: a
  mark that grew with the layer would be a lit sign across a wall of panels, and the state is
  a reminder, not content.
- **Centred.** The mark is the one thing in its layer, as the clock's block is.
- **White lines, amber sun.** White, amber, black and transparent are the clock's four colours,
  so the built-in widgets share one LED palette. A dim grey would be the usual colour of a
  placeholder on a screen; on a panel run at low brightness a dim white loses its steps (spec
  216's design), so the mark stays quiet by being small and one pixel thin, not by being dim.
  The sun is the one coloured part: it is what makes the frame a picture and not a window.
- **No animation.** Spec section 7 has the state the same at every tick. A widget that has no
  image makes no call after `pn_init`.

## The bounds of spec section 7

- Only draw calls of ABI 0.1's import table: `draw_fill`, `draw_rect`, `draw_line`,
  `draw_pixel`. At most eight calls (large mark), six for the small. No text at any size.
- Every pixel of the layer is set: the clear is the first call. The state depends only on the
  layer's size and is the same at every tick.
- It is told apart from a black picture at every size from 8 by 8, the manifest's minimum, by
  the mark. Below 8 in either dimension, sizes no user can choose, it is wholly transparent.
- Nothing is drawn over or around a picture: a still and a gif are one `draw_image` call each.

## What the stories approximate

Nothing in the pixels. The four files of AC-8 are not on `main` until the implementation adds
them, so `image-pixels.ts` computes the same bytes from the rows of AC-8's table; the draw calls
follow the pseudo-code of `docs/widget-abi.md`, and the stories compose with the ABI's integer
formula. The dashed line round the layer, the grey line round what is shown, and the 4 LEDs of
surrounding panel are marks of the design sheet and are not drawn by the widget. A story shows a
gif's frames as separate pictures and does not play them. Where a story's frame and
`docs/widget-abi.md` differ on a pixel, the document wins.
