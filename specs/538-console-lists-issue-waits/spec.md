# 538. Home lists the chains that wait for other issues: which issues each waits for, and since when

Status: written 2026-12-27 for issue #1630. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks four units: AC-3 of
[390-chain-blocks-on-issues](../390-chain-blocks-on-issues/spec.md) (by
AC-1), and AC-2 (by AC-1), AC-8 (by AC-2) and section 7 (by section 6) of
[051-console](../051-console/spec.md). Both specs are built (issues #980 and
#101 are closed), so the marks are plain and this spec's build carries out
the amended behaviour.
Not a correction of a landed spec (spec 200): spec 390 AC-3 asks that such a
record get no entry and that the console-state schema stay unchanged, so the
fix changes what a criterion asks.
Class: tooling. Domain: web-ui.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (UI and UX detail is decided by agents: the design stage and its
visual review; "What happens while it waits") and section 9 ("The console":
Home's direction A); [charter](../../docs/charter.md) (an interface kept up
to date);
[390-chain-blocks-on-issues](../390-chain-blocks-on-issues/spec.md) AC-1,
AC-3 and AC-4 (the `issues` condition, the record without a PR, and how the
wait ends) and section 2 (a view of waits left to a console spec);
[391-plan-waiting-result](../391-plan-waiting-result/spec.md) (the plan's
`waiting` result, which makes such records);
[314-home-lists-blocked-prs](../314-home-lists-blocked-prs/spec.md) (the
section this one sits beside, and whose form it follows);
[282-notices-that-ask-nothing-are-records](../282-notices-that-ask-nothing-are-records/spec.md)
AC-2 (the snapshot's `blocked` list);
[051-console](../051-console/spec.md) AC-2 (the snapshot), AC-8 (Home),
AC-14 (freshness) and section 7 (the states);
[029-design-stage](../029-design-stage/spec.md) (the design stage);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the marks); [ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md) (a landed design is not
edited).

## 1. Goal

Since spec 390 a chain can wait for other issues: the plan stage returns
`waiting` (spec 391), the chain releases its claim and slot, and a record
under `blocked/` with the condition `{ kind: "issues", issues, main_sha }`
keeps its state, usually without a pull request. The issue stays labelled
`in-progress`. `buildConsoleState` drops every such record
(`tools/scheduler/src/console/state.ts`, the `blocked` list), so the issue is
in no list of the console: not `current` (no stage runs), not `up_next`, not
`blocked`.

After this spec, the snapshot carries a list `waiting`, one entry for each
such record, and Home shows it as a section of its own: for each waiting
chain, its issue, the issues it waits for, since when, and, once the wait has
ended, that it has and why.

## 2. Out of scope

- The `blocked` list, its schema and the "Blocked PRs" section (spec 314).
  They stay as they are: a record whose condition is `issues` is still left
  out of `blocked` *(agent's call: the list and its section show pull
  requests that wait for `main` or the board, and a wait usually has no pull
  request; a list of its own keeps the snapshot's `blocked` entries and the
  landed home-blocked design true, and a console built before this spec,
  which reads `blocked` alone, never meets an entry without `pr`)*.
- The blocked record, the wait's start, its test and its end (specs 390 and
  391). Nothing under tools/scheduler/src/chain/ or
  tools/scheduler/src/service/ changes.
- Whether a waited-for issue is still open. The snapshot reads no issue for
  it; the entry links each one, and the wait's end says when none is open.
- The `waits` count and its bound of three. The issue's comment carries
  `wait <n> of 3`; the entry does not, as spec 314's entry leaves out
  `MAX_BLOCKS`.
- Ending, re-pointing or releasing a wait from the console. The section
  offers links and no control that posts a change.
- Issues that carry the `blocked` label (spec 066): they have no chain and
  no record.
- A new screen, navigation entry or count in the rail or tab bar.
- Any file under the `design/` directories of specs 051, 221 and 314.

## 3. Acceptance criteria

"Given" states of the console are built as in spec 051 section 3: the app
runs in Vitest with Testing Library and a faked `GET /state`. *A wait
record* is a record under `blocked/` whose condition's `kind` is `issues`.
*An entry* is an element of the snapshot's `waiting` list. Times are
formatted with `when` and `ago` of `console/src/shared/lib/format.ts`, against
the same `now` the other screens use. `#a, #b` stands for issue numbers, each
with `#`, joined by `, `.

- AC-1. **The snapshot lists the waits.** Given the state directory holds
  wait records (with or without `pr`) and other blocked records, when
  `buildConsoleState` runs, then the snapshot has `waiting`: one entry for
  each wait record, ordered by `since` and then by issue number, ascending,
  as `blocked` is. An entry is
  `{ issue, title, track, since, waits_for, pr?, ended_at?, abandoned? }`:
  `issue`, `since` and `track` (`state.track`) are the record's; `title` is
  the issue's title from `ctx.issues()`, `""` when it is not there;
  `waits_for` is one `{ issue, title }` for each number of the condition's
  `issues`, in the condition's order, `title` as for the entry; `pr` is the
  record's `pr.number`, and absent when the record has no `pr`; `ended_at`
  is the record's `ended.at`, absent while the wait has not ended;
  `abandoned` is the record's `ended.abandoned`, present only when
  `ended.by` is `"abandoned"`. With no wait record, or when the records
  cannot be listed, `waiting` is `[]`. `blocked` is as before: it still has
  no entry for a wait record, and every other record gives the same entry as
  before. `fitSnapshot` never cuts `waiting`.
  `schemas/scheduler/console-state.json` gains the optional property
  `waiting`, not required, so a snapshot from before this spec stays valid:
  an array of objects with no other key, `issue` an integer, `title` and
  `track` and `since` strings, `waits_for` an array of at least one
  `{ issue: integer, title: string }` with no other key, `pr` an integer,
  `ended_at` a string, `abandoned` an array of at least one integer; the
  first five are required. The `blocked` items' schema is unchanged. Every
  snapshot `buildConsoleState` builds validates against the schema.

- AC-2. **Home lists the waiting chains.** Given a snapshot whose `waiting`
  has at least one entry, then Home shows a section labelled "Waiting for
  issues", with that heading and the number of entries beside it. In
  document order it comes after "Blocked PRs" when that section is shown,
  otherwise after "Up next", and before the stat tiles, at every viewport.
  The entries are a list in the snapshot's order. The section is the same
  whether or not a claim runs and whether or not "Blocked PRs" is shown.
  Every other part of Home, the "Blocked PRs" section included, is as it was.

- AC-3. **Nothing waiting, nothing shown.** Given `waiting` is `[]`, or the
  snapshot has no `waiting` (one pushed before this spec), then Home has no
  "Waiting for issues" section or heading, is as it is today, and no error
  is thrown.

- AC-4. **What an entry says.** Each entry shows:
  1. `#<issue>`, a link to the issue on GitHub, where the chain's comment on
     the wait is, and the title, which is left out when it is empty;
  2. the track (`spec`, `design` or `issue`);
  3. `PR #<pr>`, a link to the pull request on GitHub, only when the entry
     has `pr`;
  4. the wait: `Waits for` followed by each issue of `waits_for` as
     `#<n>`, a link to that issue on GitHub, with its title after it when
     the title is not empty; every waited-for issue is shown, however many;
  5. `since <when> (<ago>)`, from `since`.

  Every link opens in a new tab and is built from the snapshot's `repo`.
  Titles are shown whole: a long title wraps and is never cut.

- AC-5. **An ended wait says so.** Given an entry with `ended_at` and no
  `abandoned`, then its wait text begins `Waited for` in place of
  `Waits for`, and the entry also says
  `Wait ended <ago>; plans again when a slot is free`, with `<ago>` from
  `ended_at`. Given an entry with `ended_at` and `abandoned`, then the wait
  text also begins `Waited for`, and the entry says
  `Wait ended <ago>: #x closed as abandoned; plans again when a slot is free`,
  with `#x` the numbers of `abandoned` (spec 390 AC-4 and AC-5: the plan is
  told so and waits only for an issue that carries the work). Given no
  `ended_at`, then none of these appears. An ended entry is told apart from
  a waiting one by its text, never by colour alone.

- AC-6. **Many waits do not push Home away.** Given more than three entries,
  then the first three are shown, followed by a button `Show all <n>` with
  `aria-expanded="false"`, `<n>` the number of entries. Pressing it shows
  every entry, and the button then reads `Show fewer` with
  `aria-expanded="true"`; pressing that returns to three. A poll that brings
  a new snapshot keeps the choice while the section stays on screen. Given
  three entries or fewer, there is no button. The count beside the heading
  is always the number of entries. The section's choice and the "Blocked
  PRs" section's are independent.

- AC-7. **The layout rules hold.** Given Home with waiting entries, one of
  them waiting for four issues whose titles are each 120 characters, and
  blocked entries beside them, at 390, 820 and 1440 px wide, with the list
  short and expanded, then the page does not scroll sideways, no text in the
  section is smaller than 14px, nothing in the section hides what overflows
  it, and at 390 px every link and button in the section is at least 44 by
  44 px.

- AC-8. **Freshness is spec 051's.** Given the snapshot is stale or the API
  is unreachable, then the section stays with the last snapshot's entries
  under the existing chip and banner, and its links and button keep working,
  since none of them posts a change.

## 4. Interfaces and files

The implementation changes or adds these files:

- `tools/scheduler/src/console/state.ts`: the `waiting` list of AC-1, built
  in `buildWith` beside `blocked` from the same listing of records.
- `schemas/scheduler/console-state.json`: the optional `waiting` property of
  AC-1. The `blocked` items are unchanged.
- `tools/scheduler/test/console.test.ts`: in the describe block of spec 282
  AC-2, the test "leaves out a record with the issues condition and no pr
  (spec 390 AC-3)" keeps its assertions on `blocked` and gains the
  assertion of AC-1 on `waiting`; new tests of AC-1 (order, titles, `pr`
  present and absent, `ended_at`, `abandoned`, `[]` with no record and with
  an unreadable record, not cut by `fitSnapshot`, the snapshot valid).
- `tools/scheduler/test/schema.test.ts`: in "console schemas (spec 051)",
  assertions that `waiting` is optional and strict (AC-1): a snapshot
  without it, with `[]` and with a full entry is valid; an entry with an
  extra key, with `waits_for: []`, or without `waits_for` is not.
- `console/src/shared/api/types.ts`: `ConsoleState` gains the optional
  `waiting`, an array of `Waiting` as the schema describes it (AC-1 to
  AC-5).
- `console/src/pages/home/Home.tsx`: the section in AC-2's place; the
  section itself may be a file of its own under `console/src/pages/home/`
  (AC-2 to AC-6).
- `console/src/app/styles.css`: the classes the design of section 6 needs,
  from the existing tokens (AC-7).
- `console/test/fixtures.ts`: snapshots with waiting entries: one with a PR
  and one without, one waiting for several issues with an empty title among
  them, more than three, one ended, one ended by abandonment, one with an
  empty title, the four long titles of AC-7, and one with both waiting and
  blocked entries. The default `snapshot` gains no `waiting`, so the
  existing Home tests also cover AC-3's missing list.
- `console/test/fixtures.test.ts`: the new snapshots are valid
  `console-state` documents.
- `console/test/screens.test.tsx`: the tests of AC-2 to AC-6 and AC-8.
- `console/test/viewport.test.ts`: the tests of AC-7 and of AC-2's order in
  the built app.

The tests were searched for spec 390's AC-3, for spec 314's and spec 282's
criteria, for the file names state.ts, console-state.json, BlockedPRs.tsx
and Home.tsx, and for the heading "Blocked PRs". None holds an assertion
this change makes false: the `blocked` list and its section are unchanged,
the fixtures that render "Blocked PRs" carry no `waiting`, so the order the
viewport test asserts for them ("Running now", "Up next", "Blocked PRs",
"Stats") stays true, and the test of spec 390 AC-3 still finds no entry in
`blocked`. The files above only gain tests.

Not changed: console/src/pages/home/BlockedPRs.tsx, the blocked record and
its schema, the chain module, the loop, the console's API and stack, the
console's Vitest configuration, and every design directory on main. Of the
files above, those under tools/scheduler/ match the sensitive-path list and
are named in backticks; no other does. The spec adds, moves and reclassifies
no persistent data store: the snapshot is built and pushed as before, and
the waiting entries are one more field of it.

## 5. Verification

- `pnpm test:affected` passes. A path under `console/` and one under
  `schemas/` make it run the whole suite, which runs the console package's
  `test`, `typecheck` and `lint` scripts through the scheduler's
  console-package test (spec 051 section 6), and CI's required `test` check
  runs it on the pull request.
- AC-1: tests in `tools/scheduler/test/console.test.ts` write wait records
  (one without `pr`, one with, one ended, one ended with
  `by: "abandoned"`) beside records of the other three kinds, and assert
  `waiting` with `toEqual`, `blocked` unchanged, `waiting: []` with no
  record and with an unreadable one, that `fitSnapshot` keeps `waiting`
  whole, and that each snapshot validates. The schema test asserts the
  valid and invalid documents of section 4.
- AC-2: a test renders Home with waiting entries and asserts the section's
  label, the count and the entries' order, with and without a running
  claim and with and without blocked entries. The viewport test asserts at
  each width the order of Home's sections: "Running now", "Up next",
  "Blocked PRs" (when present), "Waiting for issues", "Stats".
- AC-3: the existing Home tests pass unchanged (no `waiting`), and a test
  with `waiting: []` asserts no "Waiting for issues" heading or region.
- AC-4 and AC-5: tests assert the text of an entry with and without a PR,
  with several waited-for issues, with an empty title, ended, and ended by
  abandonment, and every link's address and target.
- AC-6: a test with five entries asserts three shown, the button's text and
  `aria-expanded` before and after each press, the count, that a new
  snapshot keeps the choice, and that pressing it leaves "Blocked PRs" as it
  was.
- AC-7: the viewport test asserts at the three widths, short and expanded,
  no sideways scroll, no text under 14px, no element that hides overflow,
  and at 390 px no link or button under 44 by 44 px in the section.
- AC-8: a test with a stale snapshot and one with the API failing asserts
  the section's entries still shown under spec 051's chip and banner.
- The review checks by reading that the diff changes only the files of
  section 4 and the design directory beside this spec, and that no PNG
  under the design directories of specs 051, 221 and 314 changes.

## 6. UI design

Screens: home-waiting

The design stage (spec 029) produces `design/` beside this spec: one story
file, its renders at mobile, tablet and desktop, and a `flow.md`. The
stories import the shell, the components and the fixture snapshot from spec
051's design kit, as spec 314's design does, and may show spec 314's section
beside the new one as it is drawn in `specs/314-home-lists-blocked-prs/design/`.
They add no token and no colour and change no file of an earlier design.
Home without waiting entries is the design of specs 051, 221 and 314,
unchanged, and gets no story. Loading keeps its skeleton.

**Stories of home-waiting**

| Story | What it shows |
| --- | --- |
| Default | Home with a running claim, one blocked PR, and three waiting chains: one without a PR waiting for one issue, one with a PR, one waiting for three issues, one of which has an empty title (AC-2, AC-4) |
| Many | Five waiting chains, three shown, with **Show all 5** (AC-6) |
| ManyExpanded | The same five, all shown, with **Show fewer** (AC-6) |
| EndedWhileIdle | Nothing running, no blocked PR, one wait that has ended, one ended by abandonment, and one with an empty title that still waits (AC-2, AC-4, AC-5) |

**Flow**

```
Home ── Waiting for issues ──┬── #<issue> ──────── the waiting issue on GitHub, new tab
                             ├── PR #<n> ────────── the pull request on GitHub, new tab (when there is one)
                             ├── #<n> (waits for) ─ the waited-for issue on GitHub, new tab
                             └── Show all <n> ⇄ Show fewer (in place, more than three)
```

**What the design decides**, within AC-2's order and the tokens: how the
section sits beside or under "Up next" and "Blocked PRs" from 720px and from
1200px; how an entry's parts are arranged at each width; how the list of
waited-for issues is set so that each number and title reads as one item and
wraps; whether the track is a badge, as in "Blocked PRs"; and how an ended
wait, and one ended by abandonment, are told apart from a waiting one (never
by colour alone). A wait ends by itself and asks nothing of the maintainer,
so the section looks as quiet as "Blocked PRs", quieter than the
open-questions banner, and does not use the danger colours. Its look is
close to that of "Blocked PRs" so the two read as the same kind of thing,
and its heading keeps them apart: one waits for `main` or the board, the
other for issues.

**Component mapping**

| Design piece | In the app |
| --- | --- |
| The section and its entries | `pages/home`, beside `BlockedPRs` and `UpNext` |
| Card, section head, badge, button, link | the existing classes `c-card`, `c-section-head`, `c-badge`, `c-btn`, `c-link` |
| Times | `when` and `ago` of `shared/lib/format` |

**Interaction notes.** The button is a native `button`, so Enter and Space
work, and focus stays on it when the list grows or shrinks. The section is
not a live region: a wait that starts or ends between polls changes the
list without an announcement.

**Marks.** Spec 051 section 7 gets a mark naming this design. Spec 314's UI
design section gets none: every render of `specs/314-home-lists-blocked-prs/design/`
shows a snapshot without `waiting` and stays true, and spec 314 AC-1's place
for its section (after the running claims, before the tiles) holds. Spec 390
section 2 gets none either: it says what spec 390's own build leaves out,
which stays true; the unit it points to, AC-3, is marked.

## 7. Open decisions

None.
