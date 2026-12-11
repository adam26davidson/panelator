# Console design additions: no snapshot yet, and the running stage (spec 221)

This design adds to spec 051's console design (`specs/051-console/design/`); it replaces nothing
there. Spec 051's state table gains one state, **no snapshot yet**, on all six screens, and Home
gains three stage-progress stories. Flow, navigation, breakpoints, tokens and every other state are
spec 051's and are not repeated here.

- The stories import the shell, the components, the icons and the fixture snapshot from
  `specs/051-console/design/console-kit.tsx`. The renderer resolves that import, so the kit is
  **not copied** into this directory.
- `snapshot-kit.tsx` (not a story file) holds the pieces spec 051's kit lacks: the **No snapshot
  yet** chip, the **Offline** chip without an age and its banner, the waiting message, and Home's
  body with the stage rule of this spec. Home's body markup is copied from spec 051's
  `home.stories.tsx`, which exports its stories only; the one thing changed in it is which stage
  the caption and the accessible name give.
- One token set: spec 051's, recorded in `specs/051-console/design/tokens.html`. This design adds
  no token and no colour, so it has no `tokens.html` of its own. Everything new is built from
  `--color-track`, `--color-muted`, `--color-accent`, `--color-accent-soft`, `--color-text`,
  `--text-sm`, `--text-base`, `--text-lg`, `--space-2` to `--space-8` and `--radius-md`.

Each story is rendered at mobile (390 × 844), tablet (820 × 1180) and desktop (1440 × 900) by spec
029's renderer.

## Screens and their stories

| Screen | Story | Renders | What it shows |
|---|---|---|---|
| first-snapshot | `first-snapshot--default` | `first-snapshot.png`, `.mobile.png`, `.tablet.png` | Home, signed in, `GET /state` answered `snapshot: null` (AC-6) |
| first-snapshot | `first-snapshot--questions` | `first-snapshot--questions.png`, `.mobile.png`, `.tablet.png` | the same body under the title Questions, in the narrow column (AC-6) |
| first-snapshot | `first-snapshot--unreachable` | `first-snapshot--unreachable.png`, `.mobile.png`, `.tablet.png` | Home after a poll failed while there was still no snapshot (AC-8) |
| stage-progress | `stage-progress--default` | `stage-progress.png`, `.mobile.png`, `.tablet.png` | Home, a failed verify, a pending review and a running fix (AC-4) |
| stage-progress | `stage-progress--merge-after-fix` | `stage-progress--merge-after-fix.png`, `.mobile.png`, `.tablet.png` | Home, a pending fix before a running merge (AC-1's fifth row) |
| stage-progress | `stage-progress--no-running-stage` | `stage-progress--no-running-stage.png`, `.mobile.png`, `.tablet.png` | Home, a claim none of whose stages is running (AC-5) |

## No snapshot yet

The state of a signed-in console whose API has answered and holds no snapshot. It is one more row
in spec 051's state table, on Home, Questions, History, Actions, Agents and Parameters alike.

**The shell stays.** Rail or tab bar with the current screen marked, the header with the screen's
title, the signed-in login and **Sign out** (rail foot from 720px, the account button's sheet
below) are exactly spec 051's. The Questions entry of the rail and of the tab bar carries no
count, because there is no snapshot to count from.

**The chip** reads **No snapshot yet**. It is neutral, like Loading: `--color-track` background,
`--color-muted` text (6.3:1), 14px semibold, 32px tall. Where Loading has a spinner it has a hollow
dot (8px, a 2px ring in the text colour): nothing is in progress in the browser, and an empty ring
beside the filled dots of the other chips says "nothing held". It does not count up and does not
animate. The chips side by side, the two this design adds in bold:

| State | Chip | Mark | Colours |
|---|---|---|---|
| Fresh | Updated 18 s ago | filled dot | ok |
| Stale | Stale · 4 min old | filled dot | warn |
| Unreachable with a snapshot | Offline · 6 min old | filled dot | danger |
| Loading (first request not answered) | Loading | spinner | track and muted |
| **No snapshot yet** | **No snapshot yet** | **hollow dot** | **track and muted** |
| **Unreachable without a snapshot** | **Offline** | filled dot | danger |

The word says the state in every row, so colour and mark are never alone.

**The message** is one card in place of the screen's whole content, directly under the header
(under the banner when there is one). It is the same card on all six screens: the full width of
the screen's column (1160px at most, 880px on Questions), content centred, in the layout of spec
051's Empty card so the console has one look for "nothing to show here":

- a 48px round badge in `--color-accent-soft` with a 24px clock icon in `--color-accent`
  (decorative, `aria-hidden`; stroke 2 and round caps like the kit's icons);
- the heading "Waiting for the scheduler's first snapshot", an `h2` at `--text-lg` (20px), weight
  650, in `--color-text`;
- the text, one paragraph at `--text-base` (16px) in `--color-muted` (7.8:1 on the card), at most
  480px wide: "You are signed in, but the scheduler has not sent its state to this console yet. It
  sends its first snapshot once the console block is in agents/scheduler.yaml and the scheduler is
  running. This page checks every 10 seconds and fills in when the snapshot arrives." The file
  name `agents/scheduler.yaml` is set in the mono font at 14px; the words are AC-6's, unchanged.
- padding 32px above and below and 16px at the sides on mobile, 48px and 24px from 720px.

The card carries `role="status"`, so the message is announced politely once when it appears. It
has no button and no link: nothing in the browser needs doing. No skeleton block is drawn, nothing
carries `aria-busy`, and no control that posts a change is on the page. The space under the card
stays empty; the page does not scroll at any of the three viewports.

**Unreachable without a snapshot (AC-8).** When a poll fails while the console is in this state,
the chip turns to **Offline** (danger colours, no age, because there is no snapshot whose age it
could give) and spec 051's unreachable banner appears between the header and the message, with the
words the app already has for this case: "Can't reach the console API", then "No snapshot yet.
Retrying every 10 s. Changes are off until it is back.", and **Retry now** (44px tall; full width
under the text on mobile, at the right from 720px). The message card stays as it is below the
banner. **Retry now** polls at once.

## Transitions

| From | What happens | To |
|---|---|---|
| Loading (spec 051) | the first `GET /state` answers 200 with `snapshot: null` | no snapshot yet: the skeleton is replaced by the message card, the chip changes from Loading to No snapshot yet |
| No snapshot yet | a later poll (every 10 s while visible, at once when the tab regains focus) answers with a snapshot | the same screen with its content, in whichever of spec 051's states the snapshot's age gives (fresh or stale). No reload and nothing to press: the card is replaced in place, the chip changes to Updated or Stale, the Questions count appears when there are open questions. The swap is immediate, with no animation, and focus and the address do not move |
| No snapshot yet | a poll fails (network error or a 5xx answer) | unreachable without a snapshot: chip Offline, banner above the message |
| Unreachable without a snapshot | a poll, or **Retry now**, answers again | no snapshot yet (banner gone, chip back), or the screen with its content when the answer carries a snapshot |
| No snapshot yet, or unreachable without one | tab bar or rail | another of the six screens, in the same state: the title and the marked entry change, the chip and the message do not |
| No snapshot yet | `GET /state` answers 401 | spec 051's sign-in card naming the screen |
| No snapshot yet | **Sign out** | spec 051's sign-out, unchanged |

Loading is now only the time before the first answer (AC-8).

## Stage progress: the stage named is the running one

Spec 051's rule for a segment and its label is unchanged: done is `--color-ok` with ✓ before the
name, failed is `--color-danger` and bold with ✕, running is `--color-accent` and bold, pending is
`--color-track` with the name in `--color-muted` and no mark. The stories show those four looks in
orders spec 051's design has no story for. What changes is which stage the card names.

- **A stage is running** (`stage-progress--default`, `--merge-after-fix`). The bar's accessible
  name is `Stage <i> of <n>: <name>` for the stage whose status is `running`, whatever comes before
  it. Below 720px the caption reads "fix · stage 5 of 6 · next: merge": the name bold in
  `--color-accent`, the rest in `--color-muted`, 14px. "next" is the stage listed after the running
  one, and is left out when the running stage is the last: "merge · stage 6 of 6". From 720px the
  labels say it, and the caption is not shown. A failed stage is never the one named while another
  is running: in the default story verify is red with ✕ and the card still says fix.
- **A stage that has not run in this pass is pending wherever it stands.** Review between a failed
  verify and a running fix, and fix between a done review and a running merge, are drawn like any
  pending stage: track colour, plain muted label, no mark. A grey segment between coloured ones is
  intended; it says the chain did not go through that stage this time.
- **No stage is running** (`stage-progress--no-running-stage`). The bar's accessible name is
  `Stage: <stage>` and the caption reads `<stage>` alone, where `<stage>` is the claim's `stage`
  field: bold, in `--color-text` and not in accent, because accent means running and nothing is.
  No position and no "next". In this case the caption is shown at **every** width, under the labels
  from 720px, since no label is marked and the caption is then the only visible place that says
  where the chain is. Segments and labels are drawn from the statuses as they are. The fixture is
  a question check whose asking stage the claim does not record (`stage: "question-check"`, all six
  pending, no PR yet, so no PR button).

At 820px the six label columns are 82px wide and "✓ implement" takes two lines, the mark above the
name. That comes from spec 051's label rule, which this spec leaves unchanged; nothing is clipped
or overlapped, and it is recorded as a finding of this design stage instead of being changed here.

## Component mapping (for the implementation in `console/src/`)

| Design piece (`snapshot-kit.tsx`) | In the app |
|---|---|
| `WaitingChip` (`.c-fresh.waiting`, `.c-dot.hollow`) | a branch of `features/freshness/FreshnessChip` |
| `OfflineChip`, `OfflineAlert` | the branches `FreshnessChip` and `FreshnessBanner` already have for offline without a snapshot |
| `WaitingMessage` (`.c-waiting`) | the message component the `Screen` gate renders in place of the skeleton |
| `StageProgress` (`.c-stage-caption.always`) | `StageProgress` in `pages/home/Home.tsx` |

The CSS for the four new classes is the `CSS` string at the top of `snapshot-kit.tsx`.

## Decided here (not deferred)

- The no-snapshot chip is neutral with a hollow dot, not a warning: after a deploy this state is
  expected, and it ends by itself.
- The message is a card in the look of spec 051's Empty card, at the top of the content area, with a
  clock icon, no button and no animation.
- The swap to the screen when the first snapshot arrives is immediate and moves neither focus nor
  scroll.
- With no running stage the caption shows at all widths and is drawn in the text colour.
