# The Simulator's `loading` state with its Placements columns held: flow and interaction notes (spec 443)

The one screen of spec 443 section 6, `simulator-loading-columns`, as Storybook stories in
`simulator-loading-columns.stories.tsx`, each state rendered at mobile (390 × 844), tablet
(820 × 1180) and desktop (1440 × 900) by spec 029's renderer.

## What this design revises

It revises the Simulator page as `specs/115-simulator-engine/design/` draws it (its screen
`simulator`). No file of that directory is edited (ADR 0037).

- **Replaced:** one thing: the horizontal places of the Placements table's columns in the
  `loading` state, which spec 115's renders `simulator--loading.png`,
  `simulator--loading.mobile.png` and `simulator--loading.tablet.png` draw. In those three renders
  the heading `Rate` and the dashes under it stand to the right of where `running` has them, and
  the heading `Layer` and the sizes under it stand to the left. This design's `loading` renders
  govern those places.
- **Added:** nothing. No element, no copy, no state, no control and no transition.
- **Still governed by spec 115's design** (with the later designs that revise it): everything else
  its `loading` renders draw, and the states `running`, `paused` and `failed`, and Home. The
  `running` drawn here is for comparison only and replaces nothing.
- **Tokens:** none added or changed, so this directory has no `tokens.html`. The story uses the
  app's token set and the tokens spec 115 added, which spec 115's `tokens.html` lists.

The story imports spec 115's kit (`sim-kit.tsx`: the screen, the wide column, the panel view and
the group heading) and the app's `PageHeading` and `Button` from `web/src/shared/ui`. The run bar
and the readouts are not in the kit: spec 115's story file holds them and exports only its
stories. They are restated in this story file, word for word and class for class, and the only
new markup is the component `Rate`, which is the rate cell's content with the reservation. The
story draws only the two states it needs, so the restated view has no `paused` and no `failed`.

`design.css` in this directory imports spec 115's stylesheet and adds this directory as a source
for it, so that the utilities `Rate` uses are generated. It declares no token and no value, and
it is not carried into the app.

## States and their stories

| State | Story | Renders | What it shows |
|---|---|---|---|
| `loading` (the screen's default) | `simulator-loading-columns--default` | `simulator-loading-columns.png`, `simulator-loading-columns.mobile.png`, `simulator-loading-columns.tablet.png` | spec 115's `loading`, with each rate cell following the reservation |
| `running` | `simulator-loading-columns--running` | `simulator-loading-columns--running.png`, `simulator-loading-columns--running.mobile.png`, `simulator-loading-columns--running.tablet.png` | scene `spike` at tick 120, the rates `30 Hz`, `1 Hz` and `60 Hz`, drawn by the same components |

## The reservation

Each rate cell of the Placements table is at least as wide as the text `00 Hz` set in the cell's
own type (16px, the sans face) with tabular figures, whatever the cell shows. What it shows
starts at the cell's left edge, on the same baseline as the row's layer size.

- **Why `00 Hz`.** `docs/widget-abi.md` allows a declared rate of 0, or 1 to 60, and fails the
  load of any other. With tabular figures every digit has one width, so `00 Hz` is exactly as
  wide as `30 Hz` and `60 Hz`, and wider than `1 Hz`, `0 Hz` and the dash. A table in automatic
  layout gives a column the width its widest cell asks for and shares out what is left over, so
  holding every rate cell at the width of the widest rate makes the three columns ask for the
  same widths before the modules are loaded as after.
- **How it is drawn.** The rate (or the dash) is inside one inline-block element, marked
  `data-rate-sizer`. Before the value the element has a `::before` box holding the text `00 Hz`:
  it is a block, so the element is as wide as it; it has no height and its overflow is hidden, so
  it adds no line and the row is no taller; it is not visible. It comes before the value, so the
  element's baseline is the value's own.
- **What it does not do.** It is generated content that is not visible: it is not seen, not read
  out, not selected with the text and not in the focus order. The cell has no fixed width, and
  the table stays in automatic layout at its full width, so the columns still share the room of
  each viewport as spec 115 has them.
- **The dash.** It stays where spec 115 put it: at the cell's left edge, in `--color-muted`, read
  as "not loaded yet". It is not centred in the reserved width: a rate that replaces it starts
  where the dash started.

## What `loading` shows

As spec 115's `loading`, from top to bottom: the frame with the name in the band; the eyebrow
`Runtime spike`, the `h1` `Simulator` and the lead; the well with the panel's place held at its
size (384 × 192 on mobile, 640 × 320 on tablet, 1024 × 512 on desktop) and unlit inside its edge
line; the run bar reading `Loading the simulator…` after its filled `--color-border` dot, with no
tick and no control; the group `Panel` (`128 × 64 LEDs` and its caption); and the group
`Placements`: the headings `Module`, `Rate` and `Layer`, a row for each of `spike-image`,
`spike-clock` and `spike-scroll` with its layer size and a dash for its rate, and the caption `In
drawing order, back to front.` The arrangement at each viewport is spec 115's: the readouts under
the run bar on mobile, `Panel` beside `Placements` on tablet, and a 280px column to the right of
the panel on desktop.

## The columns, as measured

The left edge and the width of each column heading, in CSS pixels from the viewport's left edge.
They were measured in the rendered story: the catalogue was built as the renderer builds it, each
story was opened in the renderer's Chromium at the viewport's size and device scale 2, and after
the fonts had loaded the bounding box of each `th` of the table's head was read
(`getBoundingClientRect`), to a thousandth of a pixel.

| Viewport | State | `Module` left | `Module` width | `Rate` left | `Rate` width | `Layer` left | `Layer` width |
|---|---|---|---|---|---|---|---|
| mobile 390 | `loading` | 16 | 175.766 | 191.766 | 87.031 | 278.797 | 95.203 |
| mobile 390 | `running` | 16 | 175.766 | 191.766 | 87.031 | 278.797 | 95.203 |
| tablet 820 | `loading` | 336 | 225.844 | 561.844 | 111.828 | 673.672 | 122.328 |
| tablet 820 | `running` | 336 | 225.844 | 561.844 | 111.828 | 673.672 | 122.328 |
| desktop 1440 | `loading` | 1128 | 137.469 | 1265.469 | 68.063 | 1333.531 | 74.469 |
| desktop 1440 | `running` | 1128 | 137.469 | 1265.469 | 68.063 | 1333.531 | 74.469 |

The two rows of each viewport are equal. The fractions come from the fonts of the host that
rendered (the widths of the words in its `system-ui` face); another host gives other fractions and
the same equality.

Measured in the same run, at each of the three viewports:

- The table, each of its three headings, each of its nine cells, the well, the group `Panel` and
  the group `Placements` have the same left edge, top edge, width and height in `loading` as in
  `running`.
- The reserved element is 41.844px wide in every row of both states. That is the width of
  `30 Hz` and of `60 Hz`; `1 Hz` is 32.703px and the dash 8.016px.
- In each row, what the rate cell shows starts at the cell's left edge, and its text box has the
  same top and height as the layer size's in the same row, so the two are on one baseline.
- The rows are as tall as spec 115's: the cells are 49.797px high in both states, as they are in
  spec 115's story.
- The page does not scroll sideways in either state. The same holds at 320px, 720px and 1200px
  wide, where the two states also agree in every box named above.

### Against spec 115's design

Spec 115's own story, built from the same commit and measured the same way, gives its `running`
the figures of the table above at every viewport, and its `loading` these:

| Viewport | `Module` left | `Module` width | `Rate` left | `Rate` width | `Layer` left | `Layer` width | `Rate` stands | `Layer` stands |
|---|---|---|---|---|---|---|---|---|
| mobile 390 | 16 | 184.094 | 200.094 | 74.188 | 274.281 | 99.719 | 8.3px right | 4.5px left |
| tablet 820 | 336 | 236.547 | 572.547 | 95.328 | 667.875 | 128.125 | 10.7px right | 5.8px left |
| desktop 1440 | 1128 | 143.984 | 1271.984 | 58.016 | 1330 | 78 | 6.5px right | 3.5px left |

The last two columns are the distance from where `running` has the heading. That is the
difference this design removes.

The renders were also compared with spec 115's pixel by pixel, at device scale 2:

- Each `running` render here is the same image as spec 115's `running` render of the same
  viewport (`simulator.png`, `simulator.mobile.png`, `simulator.tablet.png`): no pixel differs.
  So the columns of this design stand where spec 115's `running` renders have them.
- Each `loading` render here differs from spec 115's `loading` render of the same viewport only
  inside the `Rate` and `Layer` columns of the table. The pixels that differ lie within these
  boxes, in CSS pixels: on mobile from 192 to 342 across and 724 to 879.5 down; on tablet from
  562.5 to 737 across and 758 to 913.5 down; on desktop from 1266 to 1396.5 across and 420 to
  575.5 down. Everything outside them is the same image.

## Flow

Unchanged from spec 115. This design has one screen, so the transitions are those into and out of
its state.

```text
/simulator opened, or Home's link followed
  -> loading: the panel's place held, each rate "–" in a cell as wide as "00 Hz"
     -> every file fetched and pn_init returned
        -> running (or paused at tick 0 under reduced motion):
           the rates replace the dashes, and no heading or cell moves
     -> a file cannot be fetched, or a module fails to load -> failed
```

| From | Action | To |
|---|---|---|
| Home | its link to the simulator | Simulator at `/simulator`, in `loading`, drawn as here |
| `/simulator` loaded directly | | Simulator in `loading`, drawn as here |
| `failed` | **Load the simulator again** | `loading`, drawn as here |
| `loading` | every file fetched and `pn_init` returned | `running`, or `paused` at tick 0 when reduced motion is asked for: each dash is replaced by its rate in the same place, the frame is drawn in the held place, the tick and the pause control appear in the run bar, and nothing else changes; no heading and no cell of the table moves or changes size |
| `loading` | a file cannot be fetched, or a module fails to load | `failed`, as spec 115 draws it |
| Simulator, any state | the name in the band | Home; the run is stopped |

`paused` and `failed` are not drawn here. `paused` shows the same rates as `running`, so its
columns are where this design's are.

## Interaction notes

Nothing changes from spec 115.

- **Controls and focus.** `loading` has no control. Its focus order is the name in the band alone.
  The reserved element takes no focus and is no tap target.
- **Screen readers.** The state text is the polite live region (`role="status"`) and announces
  `Loading the simulator…`. Each dash is hidden from assistive technology and is followed by the
  visually hidden text "not loaded yet", so a rate cell reads "not loaded yet" until its rate
  replaces it. The reserving text `00 Hz` is never read out. The change of a rate from the dash to
  its value is not announced; the state text's change to `Running` or `Paused` is.
- **Motion.** The page has no transition or animation of its own. The rates appear in place.

## Component mapping

| Piece | In this directory | In the app |
|---|---|---|
| the rate cell's reservation | `Rate` in `simulator-loading-columns.stories.tsx` | the `data-rate-sizer` element of `Readouts` in `web/src/pages/simulator/ui/SimulatorView.tsx`, which is on `main` with the same classes |
| the run bar, the readouts, the view | `RunBar`, `Readouts`, `SimulatorView`, restated from spec 115's story file | as spec 115's `flow.md` maps them, in `pages/simulator` |
| the screen, the wide column, the panel view, the group heading | imported from spec 115's `sim-kit.tsx` | as spec 115's `flow.md` maps them |
| `PageHeading`, `Button` | imported from `web/src/shared/ui` | unchanged |

## Thresholds this design was held to

- Text: the smallest text is 14px (the headings of the table, the module names, the captions),
  measured in the rendered story. The rates and the dashes are 16px.
- Contrast: the pairs are spec 115's, each 8:1 or more. The dash and the headings are
  `--color-muted` on `--color-bg`, 8.7:1.
- Tap targets: `loading` has one, the name in the band, which is the app's frame and unchanged.
  `running` adds the pause control, 120 × 44.
- No sideways scroll of the page, at the three viewports and at 320px.
