# 221. The console names the running stage, says when no snapshot has arrived, and the snapshot marks a red verify failed and a stage not run pending

Status: written 2026-12-10 for issue #489. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks four units of [051-console](../051-console/spec.md): AC-2 (by
AC-1), AC-8 (by AC-4), AC-14 (by AC-6) and section 7 (by section 6). Spec
051 is built (issue #101 closed, the console merged as PR #457), so the
marks are plain and this spec's build carries out the amendments.
Not a correction of a landed spec (spec 200): the state of AC-6 and the
statuses of AC-1 are behaviour no landed criterion describes, and both
change what spec 051 AC-2 and AC-14 ask.
Class: bug. Domain: web-ui.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (UI and UX detail, wording included, is decided by agents: the
design stage and its visual review), section 9 ("The console": Home shows
the running issue with its stage progress; "Design first") and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[charter](../../docs/charter.md) (a mobile-friendly interface kept up to
date and improved over time; UI design goes through a dedicated design
stage with visual review);
[051-console](../051-console/spec.md) AC-2 (the snapshot's `current[].stages`
and their four statuses), AC-6 (`GET /state`), AC-8 (Home's stage progress
"with the running stage marked"), AC-14 (freshness and failure are visible)
and section 7 (the states of each screen);
[129-console-deploy](../129-console-deploy/spec.md) (the `console` block is
added to `agents/scheduler.yaml` only after a successful deploy, so a
deployed console has no snapshot until then);
[026-event-store](../026-event-store/spec.md) AC-2 (the `chain.transition`
event, written on every change of a chain's stage) and AC-3 (the index
derived from the store);
[029-design-stage](../029-design-stage/spec.md) AC-1 and AC-2 (the design
stage runs while a UI spec's design is missing and writes only the
`design/` of the issue's own spec);
[098-web-ui-profile](../098-web-ui-profile/spec.md) AC-3 (the web-ui review
judges the screens against the merged design);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) (marks on a landed
spec's text).

## 1. Goal

Three things the console shows are wrong or missing, found by the review of
PR #457 and by the implement stage of issue #101.

1. **Home names a failed stage as the current one.** `StageProgress` in
   `console/src/pages/home/Home.tsx` picks the stage it names with the first
   stage whose status is `running` or `failed`. The snapshot marks a stage
   before the running one `failed` when its newest run did not succeed, so
   with a failed review before a running fix the mobile caption and the
   bar's accessible name read "review · stage 4 of 6 · next: fix" while the
   chain is at fix.
2. **A console without a snapshot loads without end.** `GET /state` answers
   `snapshot: null` until the scheduler's first `PUT /state`, which comes
   only after the deploy has been followed by adding the `console` block to
   `agents/scheduler.yaml`. `console/src/app/ConsoleProvider.tsx` treats a
   missing snapshot as loading, so every screen shows the Loading skeleton
   and spinner for as long as that lasts and never says that the API
   answered and has nothing yet.
3. **The snapshot cannot say that verify was red or that a stage did not
   run.** `current()` in `tools/scheduler/src/console/state.ts` marks a
   stage before the running one `failed` only from a usage record, and
   everything else before it `done`. Verify leaves no usage record, so a
   red verify reads `done`; review, which the chain does not run when
   verify sends it to fix, also reads `done`. Spec 051 AC-2 lists the four
   statuses without saying when a stage has each.

After this spec the snapshot's statuses have a stated meaning taken from
what the chain did, Home names the stage that is running, and a signed-in
console with no snapshot says so on every screen and fills in by itself
when the first one arrives.

## 2. Out of scope

- A fifth stage status (`skipped` or the like), any change to
  `schemas/scheduler/console-state.json`, and any new colour or token. A
  stage that has not run reads `pending`, which the design already draws
  (section 4, "Why `pending` and no new status").
- The API: `GET /state` keeps answering `snapshot: null` with `age_s: null`
  before the first push (`console/api/handlers.ts`), and the app reads that
  answer as it is.
- Any file under `specs/051-console/design/`. The merged design of spec 051
  stays as approved; the new state and story are designed in this spec's
  own `design/` (section 6).
- What the scheduler pushes or when (spec 051 AC-3), the deploy and its
  checks (spec 129), and the size of the snapshot (issue #481).
- The compact rows of further running claims, the stage badge and every
  other part of Home; the Loading, Stale, Unreachable, Empty and signed-out
  states as spec 051 has them, except where AC-8 names the first.
- The spec and design tracks, which stay one stage named for the track,
  `running`.
- The sensitive-path list, the security review criteria, and what routes a
  sensitive diff to the security review.

## 3. Acceptance criteria

"Given" states are built as in spec 051 section 3: the snapshot through
`buildConsoleState` over a temporary state directory, the app through
Vitest with Testing Library and a faked `GET /state`.

*The stage list* is `plan, implement, verify, review, fix, merge`, in that
order (spec 051 AC-2). *The running stage* of a claim on the issue track is
the one spec 051's build already marks `running`: the claim's `stage`, the
asking stage during a question check, `plan` for a claim at `claimed`.
*The chain's start* is the newest `chain.transition` event (spec 026 AC-2)
of the claim's issue whose `from` is `claimed`: the chain's first step,
which a fresh claim takes and a resumed one does not. A claim that continues
an earlier one after a maintainer's answer or an unblock is a new claim
with a new `started_at` (the pause and the block remove the claim, the
resume writes one), and its own first transition leaves `paused` or
`blocked`; the chain's start is still the transition that began the chain,
before the pause. *The claim's trail* is every `chain.transition` event
whose `issue` is the claim's issue and whose `at` is not before the
chain's start, in the order the store holds them; when the issue has no
transition from `claimed`, the trail is empty. A stage is *entered* by a
transition whose `to` is its name and *left* by one whose `from` is its
name. A claim's *runs* are its issue's usage records that started at or
after the chain's start when the trail is not empty, and those that started
at or after the claim's `started_at` when it is empty (as today).

**The snapshot**

- AC-1. **A stage before the running one says what the chain did.** Given a
  claim on the issue track whose trail is not empty, then the stage list is
  built as today for the running stage (`running`) and those after it
  (`pending`), and each stage X before the running one takes the first of
  these that holds:
  1. `pending`, when the trail never enters X, or when a stage listed
     before X was last entered later than X was last entered. X has not run
     since the work before it last ran, so it is still to come or was not
     needed.
  2. `failed`, when the newest of the claim's runs of X has an outcome
     other than `ok`; or when X is `verify` and the newest transition that
     leaves `verify` has a `to` other than `review` or `merge`, which is
     every way out of verify but a pass.
  3. `done`.

  The trails below give the bars beside them:

  | Stages entered, oldest first | Running | plan | implement | verify | review | fix | merge |
  | --- | --- | --- | --- | --- | --- | --- | --- |
  | plan, implement, verify (red), fix | fix | done | done | failed | pending | running | pending |
  | plan, implement, verify, review, fix | fix | done | done | done | done | running | pending |
  | plan, implement, verify, review, fix, verify (red), fix | fix | done | done | failed | pending | running | pending |
  | plan, implement, verify, review, merge | merge | done | done | done | done | pending | running |
  | plan, implement, verify (red), fix, verify, review, merge | merge | done | done | done | done | pending | running |
  | plan, verify, review (a trail that never enters implement) | review | done | pending | done | running | pending | pending |
  | plan, implement, verify, review, (paused, review), fix: review asked, the maintainer answered, the resumed claim's review sent the chain to fix | fix | done | done | done | done | running | pending |
  | plan, implement, verify (red), fix, verify, (blocked, verify), review: the second verify's firmware gate blocked the chain, then it was unblocked | review | done | done | done | running | pending | pending |

  A pause or a block is not a stage of the list: the rows with one hold the
  transitions into and out of it in their trail, and the stages entered
  before it count as entered. On the issue track the one block a chain
  takes is entered from verify (the firmware gate in the chain's verify
  checks), so the last row's trail holds verify->blocked, blocked->verify
  and verify->review: the newest transition that leaves verify goes to
  review, so verify reads `done`, and fix, listed after the running review,
  reads `pending` as every stage after the running one does.

  In the second row a review whose newest run ended `failed` or `timeout`
  reads `failed`, as it does today. *(agent's call: rule 1 comes first, so
  a failed run of a stage that an earlier stage has since overtaken reads
  `pending`: the bar shows the chain's current pass, and the failure is in
  the run records and the claim's history.)*
- AC-2. **Without a trail, the earlier rule.** Given a claim on the issue
  track whose trail is empty (the event index file does not exist;
  `openIndex` or the query of the trail throws, as it does when a lock
  outlasts the index's busy timeout or a month file of the store cannot be
  read; or the index holds no transition of the issue from `claimed`), then
  each stage
  before the running one is `failed` when the newest of the claim's runs of
  it has an outcome other than `ok` and `done` otherwise, as before this
  spec. No error is thrown and the snapshot is valid against the schema
  (spec 051 AC-2, "a missing source is null or empty, never an error"). The
  existing tests of `current` in `tools/scheduler/test/console.test.ts`,
  which write no events, pass unchanged. An index file that is not a
  database is not this case: `openIndex` deletes it and rebuilds it from the
  store's month files (spec 026 AC-3), so the build reads the whole trail
  and AC-1 applies.
- AC-3. Amended by [368-console-current-chain-totals](../368-console-current-chain-totals/spec.md) AC-5: chain-wide current summary fields and summary-start ordering are additional exceptions to snapshot preservation, while the schema and existing index-open and event-store-write rules remain unchanged. **Nothing else in the snapshot changes.** Given any state
  directory, then every field of the snapshot but the `status` of stages
  before the running one of an issue-track claim is what it was, the four
  status values are the only ones, and `schemas/scheduler/console-state.json`
  is not changed. The trail is read through the event index the builder
  already opens for the metrics report (`openIndex` read-only, which loads
  the store's new lines when it opens), under the same condition (the index
  file exists) and with one open for each build; the builder writes
  nothing to the event store. *(agent's call: the index, not the month
  files, because the build runs at every tick and on every trigger and the
  index answers by issue without reading a month of events.)*

**Home's stage progress**

- AC-4. **The stage named is the running one.** Given Home's large card for
  a claim whose `stages` are plan `done`, implement `done`, verify
  `failed`, review `pending`, fix `running`, merge `pending`, then the
  bar's accessible name is `Stage 5 of 6: fix`; below 720px the caption
  reads "fix · stage 5 of 6 · next: merge"; from 720px the label of fix is
  the one marked as running, verify's carries ✕, plan's and implement's ✓,
  and review's and merge's no mark. "next" is the stage listed after the
  running one and is left out when the running stage is the last. A failed
  stage is never named as the current one while another is `running`.
- AC-5. **No running stage.** Given a claim none of whose `stages` is
  `running`, then the bar's accessible name is `Stage: <stage>` and the
  caption reads `<stage>` alone, where `<stage>` is the claim's `stage`
  field, with no position and no "next"; the segments and labels are drawn
  from the statuses as they are. *(agent's call: the snapshot's `stage` is
  what the chain reports, so the card says that and claims no position it
  cannot know.)*

**No snapshot yet**

- AC-6. **A signed-in console without a snapshot says so.** Given a valid
  session and a `GET /state` answer with `snapshot: null`, then each of the
  six screens shows the shell (rail or tab bar with the current screen
  marked, the header with the screen's title, the signed-in login and
  **Sign out**) and, in place of the screen's content:
  - the freshness chip reading **No snapshot yet**, with no spinner;
  - one message, announced politely to assistive technology
    (`role="status"`), with the heading "Waiting for the scheduler's first
    snapshot" and the text "You are signed in, but the scheduler has not
    sent its state to this console yet. It sends its first snapshot once
    the console block is in agents/scheduler.yaml and the scheduler is
    running. This page checks every 10 seconds and fills in when the
    snapshot arrives."

  No skeleton block is drawn, nothing carries `aria-busy`, the Questions
  entry of the rail and tab bar carries no count, and no control that posts
  a change is shown. The message is the same on all six screens. *(agent's
  call: the words. They say what is known (signed in, the API answered, it
  holds nothing), the usual cause after a deploy, and that nothing needs
  doing in the browser. How the chip and the message look is the design's,
  section 6.)*
- AC-7. **It ends by itself.** Given the state of AC-6, then the app keeps
  polling `GET /state` every 10 s while visible and at once when the tab
  regains focus, as in every other state. Given a later answer carries a
  snapshot, then the screen shows it without a reload, in whichever of
  spec 051's states the snapshot's age gives.
- AC-8. **Loading is the first request only, and the API failing is still
  said.** Given the first `GET /state` has not answered, then the screen
  shows spec 051's Loading state, unchanged. Given it answers 401, then
  sign-in, unchanged. Given the newest answer carried `snapshot: null` and
  a later poll fails, then the screen keeps the message of AC-6, the chip
  reads **Offline**, and the unreachable banner of spec 051 is shown above
  the message with its existing words for this case ("Can't reach the
  console API", "No snapshot yet.", "Retrying every 10 s.", **Retry now**);
  when a poll answers again the chip and banner go back to AC-6's or to the
  snapshot.

## 4. Interfaces and files

The implementation changes or adds these files:

- `tools/scheduler/src/console/state.ts`: `current()` reads each working
  claim's trail and applies AC-1 and AC-2. The index is opened once for
  each build and shared with the metrics report (AC-3).
- `tools/scheduler/test/console.test.ts`: the tests of section 5 for AC-1
  to AC-3. They record `chain.transition` events with the event store's
  `record` and create the index with `openIndex`.
- `console/src/pages/home/Home.tsx`: `StageProgress` (AC-4, AC-5).
- `console/src/app/ConsoleProvider.tsx`: the view gains a status for AC-6
  (`{ status: "waiting"; fresh: "waiting" | "offline" }`, the name being
  the implementation's), set when `GET /state` has answered and `snapshot`
  is null; `loading` remains for no answer yet.
- `console/src/app/layout/Shell.tsx` (the `Screen` gate renders the message
  of AC-6 for that status in place of the skeleton),
  `console/src/features/freshness/Freshness.tsx` (the chip's **No snapshot
  yet**; the banner's existing offline branch already covers AC-8), a
  component for the message under `console/src/features/freshness/` or
  `console/src/shared/ui/`, and `console/src/app/styles.css` for whatever
  class the design of section 6 gives the message and the chip, using the
  design's tokens only.
- `console/test/screens.test.tsx`, with `console/test/fixtures.ts` and
  `console/test/harness.tsx` as the tests need (a claim with the stages of
  AC-4, one with none running, a `GET /state` answer with a null snapshot,
  one that turns into a snapshot, one that then fails).

Not changed: `schemas/scheduler/console-state.json`, `console/api/`,
`console/infra/`, the event store and its index (`tools/scheduler/src/events/`),
the chain driver and machine, and everything under
`specs/051-console/design/`. The implementation changes nothing under this
spec's `design/` either (web-ui review criterion 8).

Sensitive paths (per `agents/sensitive-paths.txt`, the `tools/scheduler/`
entry): `tools/scheduler/src/console/state.ts` and
`tools/scheduler/test/console.test.ts`, and no other. No file under
`console/` matches a glob there; `console/vitest.config.ts` is not changed.

**Why `pending` and no new status** *(agent's call)*. The issue names two
false readings: a red verify shown as done, and a stage the chain did not
run shown as done. The first needs no new value, since `failed` exists and
only lacked a source for verify; the chain's transitions are that source,
and they are already recorded for every claim. For the second, a `skipped`
status would change the snapshot's schema and need a fifth segment look in
a design that has four, for a state that already has a true name: the
stage has not run, and the chain's loop (fix, then verify and review again)
means that in most cases it is still to come. `pending` is drawn in the
neutral track colour with no mark, which claims nothing. The one reading it
gives that a reader could question is a fix that was not needed, shown
unmarked beside a running merge; that is still truer than a ✓ on a stage
that never ran.

**Why the trail, not the claim's state** *(agent's call)*. The claim
records where the chain is, not how it got there: nothing in `ChainState`
says whether fix was entered from a red verify or from a review, and the
run records hold nothing for verify. The `chain.transition` events hold
exactly that and are written before the driver continues, so the index
that loads them on open is current at each build.

## 5. Verification

`pnpm test` from the repository root passes, and
`pnpm -F @panelator/scheduler typecheck` and the console's `typecheck` and
`lint` scripts are clean.

- AC-1: tests in `tools/scheduler/test/console.test.ts` build a claim at
  the row's running stage (`fix`, `review` or `merge`) with the transitions of each row of AC-1's table
  recorded in the event store and assert the six statuses of that row; one
  more gives the second row's review a newest run with outcome `failed`
  and asserts `review: failed`. The rows with a pause and a block are built
  as the service leaves them: the claim's `started_at` is after the pause
  or the block ended, the transitions before it are in the store, and the
  test asserts the row's statuses, plan, implement and verify among them.
- AC-2: the existing tests of `current` pass unchanged. A test with a
  claim, runs with a failed review, the claim's transitions in the store, an
  existing index file, and an entry in the events directory with a month
  file's name that is a directory holding a file (so its size is not
  zero on any file system, and `openIndex` throws when it reads it to load
  the store) asserts the earlier statuses (`failed` review, `done` for the rest
  before the running stage), that the build does not throw, and a valid
  snapshot. A second test puts a file that is not a database at the index's
  path with the claim's transitions in the store and asserts AC-1's
  statuses for that trail.
- AC-3: a test asserts the snapshot of a state directory with a trail is
  valid against `console-state` and that the event store's files are
  byte for byte the same after the build.
- AC-4, AC-5: tests in `console/test/screens.test.tsx` render Home with the
  fixture claim of AC-4 and assert the bar's accessible name and the
  caption's text, and with a claim that has no running stage and assert
  `Stage: <stage>` and the caption without "stage" and "next".
- AC-6: for each of the six screens, a test answers `GET /state` with a
  null snapshot and asserts the chip's text, the message's heading and
  text, that no element has `aria-busy="true"`, and that the screen's
  title is shown.
- AC-7: a test answers first with a null snapshot and then with a
  snapshot, and asserts the screen's data appears and the message is gone.
- AC-8: the existing loading test passes unchanged (a request that never
  answers still shows **Loading** and skeleton blocks); a test answers with
  a null snapshot, then fails the next poll, and asserts **Offline**, the
  banner's "No snapshot yet." and the message of AC-6 still present.
- The web-ui review reads Home's stage progress and the no-snapshot state
  at the three viewports against the renders of section 6.

## 6. UI design

> Amended by [369-console-stage-labels-fit](../369-console-stage-labels-fit/spec.md) section 6: the stage-progress label layout is revised in that spec's own design so a mark and full name fit together on one line, while this spec's stage meaning, responsive visibility and first-snapshot design remain unchanged.

Screens: first-snapshot, stage-progress

The design stage (spec 029) produces `design/` beside this spec. It holds
two story files and their renders at mobile, tablet and desktop, and a
`flow.md` with the notes below. The stories take the shell, the components
and the fixture snapshot from spec 051's kit by importing
`specs/051-console/design/console-kit.tsx`, so both designs use one token
set and one shell; they add no token and no colour, and they change no file
of spec 051's design. A piece the kit lacks (the message, the chip's new
wording) is built in this `design/` from the kit's tokens. Given the
renderer cannot resolve an import from outside this `design/`, the design
stage copies the kit file in unchanged and says so in `flow.md`.

- **first-snapshot.** The state of AC-6. The default story is Home; the
  states are `Questions` (the narrow column), so that the review sees the
  message is the same body under another title, and `Unreachable` (AC-8:
  the offline banner above the message, the chip reading Offline). The
  design decides where the message sits in the content area, its size and
  whether it carries an icon, and how the **No snapshot yet** chip looks
  beside spec 051's Loading, Stale and Offline chips, within the tokens.
  The words are AC-6's.
- **stage-progress.** Home with the claim of AC-4 as the default story (a
  failed verify, a pending review and a running fix), and the states
  `MergeAfterFix` (the fifth row of AC-1's table: a pending fix before a
  running merge) and `NoRunningStage` (AC-5). The design changes nothing
  about how a segment or label of each status is drawn (spec 051's
  `flow.md`, "Stage progress"); the stories show those four looks in
  orders spec 051's design has no story for, and the caption and
  accessible name of AC-4 and AC-5.

`flow.md` records: that this design adds to spec 051's (its state table
gains "no snapshot yet" on all six screens and Home gains the three
stage-progress stories); the transition from the no-snapshot state to the
screen when the first snapshot arrives (no reload, nothing to press); and
that the rule for which stage the caption names is "the running stage".
Flow, navigation, breakpoints and every other state are spec 051's and are
not repeated.

## 7. Open decisions

None.
