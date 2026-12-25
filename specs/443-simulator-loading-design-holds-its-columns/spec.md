# 443. The Simulator's `loading` state is drawn again with its Placements columns held

Status: written 2026-12-25 for issue #1237. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks one unit: [115-simulator-engine](../115-simulator-engine/spec.md)
section 7 (by AC-1). Spec 115 is built (issue #435 is closed), so the mark
is plain. The amended drawing is made by this spec's design stage, not by
spec 115's build.
Not a correction of a landed spec (spec 200): the fix needs new renders, and
neither a correction nor an implementation may change spec 115's `design/`
(ADR 0037, web-ui review criterion 8).
Class: bug. Domain: web-ui.
Parent: docs/designs/product-v0-build.md
Derives from: [ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(a change to what a landed design draws is a new spec with its own
`design/`);
[360-landed-design-changes-through-a-new-spec](../360-landed-design-changes-through-a-new-spec/spec.md)
(the rule in the prompts and criteria);
[115-simulator-engine](../115-simulator-engine/spec.md) AC-14 ("nothing
moves when the modules arrive") and section 7 (the `simulator` screen and
its `loading` state);
[product-v0-build](../../docs/designs/product-v0-build.md) (the browser
engine and its page, the part spec 115 covers).

## 1. Goal

Spec 115's design says, in `specs/115-simulator-engine/design/flow.md`,
"Nothing moves between `loading`, `running` and `paused`: the well, the bar
and the readouts keep their places and sizes." Its three `loading` renders
do not show that. The story that drew them
(`specs/115-simulator-engine/design/simulator.stories.tsx`) puts a bare
dash in the rate cell of an automatic-layout table, so the `Rate` column is
as narrow as the dash and the table shares out the spare width differently.
The `Rate` and `Layer` headings therefore stand a few CSS pixels from where
the `running` renders have them. The review of PR #1162 gave 4 to 11 CSS px.
A crop of the desktop pair, read by this spec's author, shows `Rate` about
6 px to the right and `Layer` about 3 px to the left; neither figure was
measured in a browser.

The page is right. Since PR #1162 (issue #537) its rate cell holds the
width of `00 Hz` in every state, a unit test and a browser test pin that,
and the page's columns stay put. A review that compares the page with
spec 115's `loading` renders finds the same difference each time, and the
page cannot be changed to remove it without breaking AC-14 of spec 115.

A landed design is not edited (ADR 0037). So this spec draws the `loading`
state again, in its own `design/`, with the rate cell's width reserved as
the page reserves it, and marks spec 115's UI design section so that a
reader of spec 115 is sent to the drawing that governs.

## 2. Out of scope

- **Spec 115's `design/`.** No file there changes, in this spec's PR, in the
  design PR or in any later PR of this issue. Its three `loading` renders
  stay as the record of what spec 115's implementation was reviewed
  against. Everything they draw other than the horizontal places of the
  Placements table's columns still governs.
- **The page, its tests and its stories.** The page already does what this
  design draws (AC-3). This spec asks for no change under `web/`.
- **The other states and Home.** `running`, `paused`, `failed` and Home are
  as spec 115's design has them, with the later designs that revise them.
  This spec draws `running` once more only so that its own `loading` can be
  compared with it (AC-2); that drawing replaces nothing.
- **Rates wider than two digits.** `docs/widget-abi.md` allows a declared
  rate of 0, or 1 to 60, and fails the load of any other, so `00 Hz` is as
  wide as any rate the page can show. A wider rate is a change to the ABI
  and not this spec's.
- **Tokens.** The design adds none and changes none.
- **The scheduler, the design stage and the review criteria.** Nothing
  about how a design is made or judged changes.

## 3. Acceptance criteria

*The reservation* is the rule the page follows on `main`: each rate cell of
the Placements table is at least as wide as the text `00 Hz` set in the
cell's own type with tabular figures, whatever the cell shows, and what it
shows starts at the cell's left edge on the same baseline as the row's
layer size. *The viewports* are the design stage's three: mobile, tablet
and desktop.

- AC-1. **`loading` is drawn with the reservation.** Given this spec's
  `design/`, then the screen `simulator-loading-columns` is the Simulator
  page in its `loading` state at the three viewports. It shows what spec
  115's `loading` shows: the frame, the heading, the panel's place held at
  its size and unlit inside its edge line, the run bar reading `Loading the
  simulator…` with no tick and no control, the group `Panel`, and the group
  `Placements` with each module's name and layer size and each rate as `–`
  (to a screen reader, "not loaded yet"). The one change is that each rate
  cell follows the reservation. The copy, the type, the colours, the
  spacing and the arrangement at each viewport are spec 115's; nothing is
  added to the screen and nothing is taken from it.
- AC-2. **The same source draws `running`, and the two agree.** Given the
  design's story file, then it also draws the state `running` (scene
  `spike`: the rates `30 Hz`, `1 Hz` and `60 Hz`, tick 120) with the same
  components and the same reservation, rendered at the three viewports.
  Given the two states at one viewport, then the Placements table, each of
  its three column headings and each of its nine cells has the same left
  edge, top edge, width and height in both, and so have the well and the
  group `Panel`. The `running` drawn here shows the columns where spec
  115's `running` renders have them, because `30 Hz` and `60 Hz` are as
  wide as `00 Hz` in tabular figures; spec 115's `running` and `paused`
  renders keep governing those states. `flow.md` in this design holds a
  table giving, for each viewport and each of the two states, the left
  edge and the width of the headings `Module`, `Rate` and `Layer` in CSS
  pixels as the design stage measured them in the rendered story, and the
  two rows of each viewport are equal.
- AC-3. **The page already matches and is not changed.** Given `main` as
  it is when this spec is written, then
  `web/src/pages/simulator/ui/SimulatorView.tsx` wraps each rate in a
  `data-rate-sizer` element that follows the reservation in every state;
  the test "the rate cells carry the same width reservation in loading and
  in running" in `web/src/pages/simulator/ui/SimulatorView.test.tsx`
  requires the same reservation in both states; and the test "nothing moves
  between loading, running and paused" in `web/e2e/simulator.spec.ts`,
  which Playwright runs at the three viewports, requires the table, every
  heading and every cell to keep its left edge, top edge, width and height
  from `loading` to `running` and to `paused`. Given this design on `main`,
  then the page shows `loading` as the design draws it, and nothing under
  `web/` needs to change for this spec. *(agent's call)* The spec asks for
  no change that would exist only to give the issue a diff: when the plan
  stage finds, by reading the page and the tests named here against this
  design's renders, that what the issue asks for holds on `main`, it says
  so as an issue that needs no change (ground `on_main`). Should it find a
  difference between the page and this design, the page follows the
  design, within section 4.
- AC-4. **Spec 115 points here and its design is untouched.** Given
  `specs/115-simulator-engine/spec.md`, then its section 7 starts with a
  mark that names this spec and AC-1, and the text after the mark is
  unchanged. Given the files changed by this spec's PR, by its design PR
  and by any implementation PR of this issue, then none is under
  `specs/115-simulator-engine/design/`.

## 4. Interfaces and files

- `specs/443-simulator-loading-design-holds-its-columns/design/` (new): the
  story file, the renders and `flow.md` that section 6 lists, made by the
  design stage. An implementation PR does not edit them.
- `specs/115-simulator-engine/spec.md`: the mark of AC-4, written by this
  spec's own PR.
- `docs/designs/product-v0-build.md`: this spec's bullet under
  `## Children`, written by this spec's own PR.

The implementation is expected to change no file (AC-3). If the plan stage
finds that the page differs from this design, its scope is
`web/src/pages/simulator/ui/SimulatorView.tsx`,
`web/src/pages/simulator/ui/SimulatorView.test.tsx`,
`web/src/pages/simulator/ui/SimulatorView.stories.tsx` and
`web/e2e/simulator.spec.ts`, and nothing else.

The tests were searched for spec 115 and its AC-14, for `data-rate-sizer`
and `00 Hz`, and for the name of the page's view. The hits that concern the
rate cell are the two tests AC-3 names. This spec makes no assertion of
theirs false and asks for no new one, so no test changes. No sensitive path
is needed.

## 5. Verification

- **This spec's PR** is documentation only. The spec stage runs
  `pnpm test:docs` and gives its output in the PR's description; CI's
  required `test` check runs the same on the PR.
- **The design stage** renders the two states at the three viewports,
  measures the headings in the rendered story and writes the table of AC-2
  into `flow.md`. How it measures is its own call.
- **The design review**, by looking and reading: each `loading` render
  against the `running` render of the same viewport, for the places of the
  three headings and the cells under them (AC-2); each `loading` render
  against spec 115's render of the same state and viewport, for everything
  else on the screen (AC-1); each `running` render against spec 115's
  `running` render of the same viewport, for the columns (AC-2); the table
  in `flow.md` against the renders; the story's source, for the
  reservation as this spec defines it; and the list of changed files it is
  handed, which holds nothing outside this spec's `design/` (AC-4).
- **The plan stage**, by reading: the page's view and the two tests of
  AC-3 against the design's renders and `flow.md`. The two tests are part
  of the suite that CI's required `test` check runs on every push to
  `main`, so their passing on `main` is that check's conclusion and not a
  report of this spec.
- **The spec review**, by reading: the mark on spec 115 section 7 and the
  unchanged text after it (AC-4), and the changed-file list it is handed.
- No reviewer runs a command, and no criterion rests on a stage's report
  alone.

## 6. UI design

Screens: simulator-loading-columns

This design revises one thing in the landed design
`specs/115-simulator-engine/design/`: the horizontal places of the
Placements table's columns in the `loading` state of its screen
`simulator`, which its renders `simulator--loading.png`,
`simulator--loading.mobile.png` and `simulator--loading.tablet.png` draw.
It edits no file of that directory. Its drawing governs the `loading`
state's Placements table; spec 115's design, with the later designs that
revise it, governs everything else, tokens included.

Flow, unchanged from spec 115:

```text
/simulator opened, or Home's link followed
  -> loading: the panel's place held, each rate "–" in a cell as wide as "00 Hz"
     -> every file fetched and pn_init returned
        -> running (or paused at tick 0 under reduced motion):
           the rates replace the dashes, and no heading or cell moves
     -> a file cannot be fetched, or a module fails to load -> failed
```

Artifacts, made by the design stage in this spec's own `design/`:

- A catalogue story for `simulator-loading-columns`. Its default state is
  `loading` (AC-1). A second state, `running`, is drawn by the same
  components for the comparison of AC-2.
- Renders of both states at mobile (390 × 844), tablet (820 × 1180) and
  desktop (1440 × 900).
- `flow.md`, which names the design it revises, says what it replaces (the
  column places of the three `loading` renders) and that it adds nothing,
  states the reservation, and holds the table of AC-2.
- No `tokens.html`: no token is added or changed.

Component mapping. The story imports spec 115's kit
(`specs/115-simulator-engine/design/sim-kit.tsx`: the screen, the wide
column, the panel view and the group heading) without editing it. The
view, the run bar and the readouts are not in the kit: they are in spec
115's story file and are not exported, so the story draws them from a copy
in this design's directory with the reservation added to the rate cell, or
from the app's own `SimulatorView`, whichever the design stage finds gives
the truer drawing. In the app the rate cell maps to the `data-rate-sizer`
element of `Readouts` in `web/src/pages/simulator/ui/SimulatorView.tsx`,
and every other piece maps as spec 115's `flow.md` has it.

Interaction notes. Nothing changes: `loading` has no control, the focus
order is the name in the band alone, the state text is the polite live
region, and each dash reads "not loaded yet" to a screen reader. The
reservation is not read out and takes no focus. The thresholds are the
design stage's own and are met as in spec 115: text at least 14 CSS
pixels, WCAG AA contrast, no sideways scroll of the page.

## 7. Open decisions

None.
