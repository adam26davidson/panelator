# Hardware screen and seven-entry navigation (spec 446)

This design revises [spec 051's console design](../../051-console/design/flow.md) in one respect and adds one
screen (ADR 0037):

- **Replaced:** the navigation. Spec 051 draws six destinations; this design draws seven. The landed renders of
  the six screens keep their six-entry navigation as the record of that design; the app follows this one.
- **Added:** the screen Hardware at `/hardware`.

Nothing else of spec 051, 221, 314 or 369 changes. The stories import spec 051's kit (tokens, classes, icons,
freshness chip and banner, skeleton) and spec 221's waiting message. [`hardware-kit.tsx`](hardware-kit.tsx) holds
what they lack: the shell with seven destinations, the label table and the sections of the screen.

**Tokens.** No token is added or changed, so there is no `tokens.html`. Every colour, size and radius is one of
[spec 051's tokens](../../051-console/design/tokens.html) or a base token of `tools/design-stage/src/tokens.css`.
The breakpoints are spec 051's: `min-width: 720px` (`--bp-tablet`) and `min-width: 1200px` (`--bp-desktop`).

## Flow

```
any screen ── navigation ── Hardware ──┬── hardware/status.yaml on GitHub, new tab
                                       └── hardware/tracking.md on GitHub, new tab
```

| From | Action | To |
| --- | --- | --- |
| Any screen, from 720px | Press Hardware in the rail | Hardware (one press) |
| Any screen, below 720px | Press More, then Hardware in the sheet | Hardware (two presses) |
| Hardware | Press `hardware/status.yaml` or `hardware/tracking.md` | That file on GitHub (`main`), in a new tab with `rel="noreferrer"` |
| Hardware, signed out | Sign in with GitHub | Back to Hardware |

The Hardware page has no other link, no form, no input and no control that changes anything. It makes no
request but `GET /state`.

## Navigation (`console-nav`, in the app `widgets/nav`)

- **From 720px:** the rail lists seven entries in this order: Home, Questions, History, Actions, Agents,
  Parameters, Hardware. Each is 44px high. The open-question count stays on Questions. Hardware has no count.
- **Below 720px:** seven labelled tabs do not fit 360px at 14px text, so the bar holds five: Home, Questions,
  History, Actions and **More**. More is a native `button` with `aria-expanded` and `aria-controls`. It opens a
  sheet above the bar's right end with Agents, Parameters and Hardware, each a 48px row with its icon. The
  rule is the rail's order: the first four are tabs, the rest are under More.
- When the current screen is under More, the More tab carries the current mark (accent colour, bold, the top
  bar) and its accessible name is "More: Hardware, current screen". In the sheet the current entry has
  `aria-current="page"` and the accent-soft background.
- The sheet closes when an entry is chosen, on Escape, and on a press outside it. Focus returns to More on
  Escape. Opening the sheet moves no focus. It is not a modal and has no backdrop.
- Hardware's icon is a chip with pins (`shared/ui/Icon.tsx`, `chip`); More's is three dots (`more`).

| Story | Render stem | Shows |
| --- | --- | --- |
| HomeCurrent | `console-nav` | Seven destinations, Home current, two open questions |
| HardwareCurrent | `console-nav--hardware-current` | Hardware current in the rail; below 720px More is current |
| MoreOpen | `console-nav--more-open` | The sheet open on Hardware below 720px (from 720px it equals HardwareCurrent) |

## The Hardware screen (`hardware`, in the app `pages/hardware`)

Order from the top: the intro line with the two links; the old-evidence notice when AC-12 applies; then the
sections. Each section is a `section` with an `h2`; its tally, when it has one, sits at the end of the heading
row and is counted from the states shown.

1. **The rig today.** Two cards.
   - *Answers.* "Serial work" and "Optical and on-panel checks", each with its fixed verdict and, when not
     positive, a line starting "Why:". Then "The limits, whatever the lines above say", three sentences that
     are always shown. From 1200px the question is in a 300px column beside its answer; below, it is above it.
   - *Reported wiring* and *Observed on the rig host*: two bordered groups, tagged "A report" and
     "An observation". Side by side from 1200px; stacked below, the report first. Conflicts of the rig follow
     the groups, and a stale report carries the note that its age attaches and detaches nothing.
2. **Prototype.** Revision, stage, check day and freshness, requirements, then the eleven gates as a list (two
   columns from 1200px).
3. **Order.** The replacement note, the five separately labelled states (one column on a phone, two from
   720px, five from 1200px), the package match, age and freshness, then the five evidence kinds.
4. **Actions.** The sentence that a reminder is not permission to act; the truncation note; open actions,
   overdue first, then due today, scheduled, no date, unreadable. Below 1200px an action is a block of labelled
   cells; from 1200px it is a row of a six-column table. Resolved actions are behind the disclosure.
5. **Supplier checks.** The nine checks, each with its state and, when open, "Open because …" with up to three
   reasons; the seven counts; age and freshness.
6. **Units and acceptance.** Unit counts; registered, assembled, bare, reworked; where units are assigned; the
   seven checks by six states; passing units, qualification, age; the nine readiness gates.
   The check matrix is one real `table`. From 1200px it is seven rows by six columns. Below, each row is a
   block: the check's name, then six labelled counts in three columns. A zero is muted so the others stand out.
7. **History.** Kept observations as runs, newest first; the last candidate; the counts of attempts; the
   sentence on earlier attempts.
8. **Reader notes.** Only when the summary has issues: section, note, count.

**Marks.** Every state is a shape and a word, so none is told apart by colour alone.

| Mark | Colour | Used for |
| --- | --- | --- |
| Check | `--color-ok` on `--color-ok-soft` | `passed`, `met`, and nothing else |
| Cross | `--color-danger` on `--color-danger-soft` | `failed`, `rejected`, the reader failed |
| Ring | `--color-warn` on `--color-warn-soft` | `open`, `preliminary` |
| Ring | `--color-text` on `--color-surface`, bordered | `pending`, `untested`, `deferred`, `not-recorded`, `scheduled` |
| Struck ring | `--color-warn` | "Not established", `absent`, `ambiguous` |
| Dash | `--color-muted`, no fill | `unavailable`, `unknown`, `resolved`, no due date, "Not recognised" |
| Filled dot | `--color-accent` on `--color-accent-soft` | `candidate`, `held`, `current`, `accepted`, the two positive answers |
| Triangle | `--color-warn`, or `--color-danger` for overdue | A conflict, `stale`, due today, overdue, old evidence |

The success colour appears only with the check. A positive answer of the rig section and `accepted` use the
accent dot: they are statements, not passes. An unavailable section is a dashed, unshadowed box in muted text
with the heading, "Unavailable" and the reason's sentence, and shows none of its gates, checks or counts.
There is no overall indicator.

**Words.** Every value is shown through the label table (`WORDS`, `STATE` and `DUE` in the kit; one module in
`pages/hardware`). It has one entry for each member of each list of the evidence schema. A value it does not
hold reads "Not recognised" with the dash. A `null` count reads "not recorded". When the evidence is old, every
age reads "<age>, as of <instant>".

**What collapses.** One thing: the resolved actions, closed by default, behind "Show n resolved actions". It
is a native `button` with `aria-expanded` and `aria-controls`; focus stays on it; its label changes to "Hide n
resolved actions". The rig section, every conflict, the old-evidence notice, the open actions and every other
section never collapse.

**Interaction notes.** The page is not a live region; the two notices use `role="status"`. Gates, checks and
readiness gates are lists with text states; the matrix and the reader notes are tables with `scope` on their
headers. Conflict and note boxes are `role="note"`. A new snapshot replaces the page in place, without
animation or focus change; the disclosure keeps its state.

| Story | Render stem | Shows |
| --- | --- | --- |
| UsbOnly | `hardware` | The #446 case: candidate present, optical unavailable, the limits |
| BoardAbsent | `hardware--board-absent` | No candidate after an earlier one, the conflict, the last candidate, two runs |
| Conflicting | `hardware--conflicting` | A wiring, an order and an acceptance conflict, each in its section |
| Replacement | `hardware--replacement` | A replacing attempt, five job states, actions of both attempts, one overdue |
| NoRegister | `hardware--no-register` | Register-fed sections unavailable (`no-producer`), rig and prototype present |
| ReaderFailed | `hardware--reader-failed` | Old evidence, the failed read's reason, "Not established" |
| ReaderFailedNothingKept | `hardware--reader-failed-nothing-kept` | AC-11: a failed read with no evidence kept (not in the spec's table) |
| NothingRead | `hardware--nothing-read` | A snapshot without `hardware` |
| Largest | `hardware--largest` | The largest document, with the resolved actions open |
| Accepted | `hardware--accepted` | Every gate met, the revision accepted, evidence after acceptance |
| Loading | `hardware--loading` | Spec 051's loading chip and skeletons |
| SignedOut | `hardware--signed-out` | Spec 051's sign-in card, returning to Hardware |
| Unreachable | `hardware--unreachable` | Spec 051's unreachable banner over the last snapshot; evidence labelled old |
| Stale | `hardware--stale` | Spec 051's stale banner and the old-evidence notice |
| NoSnapshot | `hardware--no-snapshot` | Spec 221's "No snapshot yet" chip and waiting message |

Each stem has `.png` (1440 by 900), `.tablet.png` (820 by 1180) and `.mobile.png` (390 by 844), full page at
device scale 2.

## Component mapping

| Design piece | In the app |
| --- | --- |
| `HardwarePage` and its sections | `console/src/pages/hardware` |
| `WORDS`, `STATE`, `DUE`, `CONFLICT_SECTION` | the label table, one module in `pages/hardware` |
| `Shell7` (rail, tab bar, More sheet) | `console/src/widgets/nav/nav.tsx` |
| `HwIcon.chip`, `HwIcon.more` and the marks | `console/src/shared/ui/Icon.tsx` |
| `.hw-*` classes | `console/src/app/styles.css`, from the existing tokens |
| Ages and instants | `console/src/shared/lib/format` |
