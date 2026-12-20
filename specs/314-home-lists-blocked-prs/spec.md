# 314. Home lists the blocked pull requests: what each waits for, since when, and how often the issue has blocked

Status: written 2026-12-19 for issue #662. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks two units of [051-console](../051-console/spec.md): AC-8 (by AC-1)
and section 7 (by section 6). Spec 051 is built (issue #101), so the marks
are plain and this spec's build carries out the amendments.
Not a correction of a landed spec (spec 200): no landed criterion asks a
screen to show the blocked records.
Class: tooling. Domain: web-ui.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (UI and UX detail is decided by agents: the design stage and its
visual review) and section 9 ("The console": Home's direction A, "Design
first"); [charter](../../docs/charter.md) (an interface kept up to date);
[282-notices-that-ask-nothing-are-records](../282-notices-that-ask-nothing-are-records/spec.md)
AC-2 (the snapshot's `blocked` list) and section 2 (showing it on Home "gets
its own spec with the design stage");
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-4 (the blocked record) and section 2 (the console left to a finding);
[229-block-cause-and-end-recorded](../229-block-cause-and-end-recorded/spec.md)
AC-3 (`ended`: the block has ended, the record waits for a slot);
[125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md)
AC-2 (a `paths` block can end by age);
[051-console](../051-console/spec.md) AC-8 (Home), AC-14 (freshness) and
section 7 (the states);
[221-console-running-stage-and-first-snapshot](../221-console-running-stage-and-first-snapshot/spec.md)
section 6 (how a later design adds to spec 051's);
[029-design-stage](../029-design-stage/spec.md) and
[098-web-ui-profile](../098-web-ui-profile/spec.md) (the design stage and the
review against its output);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the marks).

## 1. Goal

A chain that blocks gives up its claim and leaves a record under `blocked/`
in the scheduler's state directory. Its issue stays labelled `in-progress`
while Home lists claims only, so no screen says why nothing is happening on
it. Since spec 282 a block sends no Telegram notice either.

Half of what issue #662 asks is already on `main`. Since spec 282 AC-2,
`buildConsoleState` puts every blocked record in the snapshot as `blocked`,
with its issue, title, track, PR, start, condition, block count and, once the
block has ended, when it did. Nothing under `console/src` reads the list.

After this spec, a person who opens Home sees each blocked pull request, what
it waits for, since when, and how many times its issue has blocked on main,
without reading the state directory.

## 2. Out of scope

- The snapshot, its schema and the blocked record. Spec 282 AC-2 carries
  every field the list needs.
- Ending, retrying or releasing a block from the console. The list offers
  links and no control that posts a change.
- Issues that are `in-progress` without a claim for another reason. A chain
  paused on a question is on Questions.
- Issues that carry the `blocked` label because they wait for another issue.
  They have no chain and no record. The heading says "Blocked PRs" so the two
  are not confused.
- A history of past blocks. The events `block.started` and `block.ended`
  hold it (spec 229).
- A new screen, navigation entry or count in the rail or tab bar.
- Any file under the `design/` directories of specs 051 and 221.

## 3. Acceptance criteria

"Given" states are built as in spec 051 section 3: the app runs in Vitest
with Testing Library and a faked `GET /state`. *An entry* is an element of
the snapshot's `blocked` list (spec 282 AC-2). Times are formatted with the
console's existing helpers in `console/src/shared/lib/format.ts`: `when`
("22 Nov 07:45") and `ago` ("3 h ago"), against the same `now` that the other
screens use.

- AC-1. **Home lists the blocked PRs.** Given a snapshot whose `blocked` has
  at least one entry, then Home shows a section labelled "Blocked PRs", with
  that heading and the number of entries beside it, after the running claims
  (or the idle card) and before the stat tiles in document order at every
  viewport. The entries are a list in the snapshot's order, oldest block
  first. The section is the same whether or not a claim is running. Every
  other part of Home is as it was.
- AC-2. **Nothing blocked, nothing shown.** Given `blocked` is `[]`, or the
  snapshot has no `blocked` (one stored before spec 282), then Home has no
  "Blocked PRs" section or heading and is as it is today, and no error is
  thrown.
- AC-3. **What an entry says.** Each entry shows:
  1. `#<issue>`, a link to the issue on GitHub, where the chain's comment on
     the block is, and the title, which is left out when it is empty;
  2. the track (`spec`, `design` or `issue`);
  3. `PR #<pr>`, a link to the pull request on GitHub;
  4. what it waits for, by `kind`, with `<w>` the entry's `waits_on`:

     | `kind` | Text |
     | --- | --- |
     | `main_green` | `Waits for check <w> to be green on main` |
     | `paths` | `Waits for a change on main to <w>` |
     | `board` | `Waits for the test board` |

  5. `since <when> (<ago>)`, from `since`;
  6. the block count: `1 block on main`, or `<n> blocks on main` for 2 and
     more. It is left out when `blocks` is 0.

  Both links open in a new tab and are built from the snapshot's `repo`.
  `<w>` is shown whole: a long list of paths wraps and is never cut.
- AC-4. **An ended block says so.** Given an entry with `ended_at`, then its
  wait text begins `Waited` in place of `Waits`, and the entry also says
  `Block ended <ago>; resumes when a slot is free`, with `<ago>` from
  `ended_at`. Given no `ended_at`, then neither appears. The text does not say
  that the awaited change happened: a `paths` block can also end by age,
  with main unchanged (spec 125 AC-2), and the snapshot does not tell the two
  ends apart.
- AC-5. **Many blocks do not push Home away.** Given more than three entries,
  then the first three are shown, followed by a button `Show all <n>` with
  `aria-expanded="false"`, where `<n>` is the number of entries. Pressing it
  shows every entry, and the button then reads `Show fewer` with
  `aria-expanded="true"`; pressing that returns to three. A poll that brings
  a new snapshot keeps the choice while the section stays on screen. Given
  three entries or fewer, then there is no button. The count beside the
  heading is always the number of entries, not the number shown.
- AC-6. **The layout rules hold.** Given Home with blocked entries, one of
  them waiting for a path of 120 characters without a space, at 390, 820 and
  1440 px wide, with the list short and expanded, then the page does not
  scroll sideways, no text is smaller than 14px, and at 390 px every link and
  button is at least 44 by 44 px.
- AC-7. **Freshness is spec 051's.** Given the snapshot is stale or the API
  is unreachable, then the section stays with the last snapshot's entries
  under the existing chip and banner, and its links and button keep working,
  since none of them posts a change.

## 4. Design notes (agent's calls)

- **Home, not a seventh screen** *(agent's call)*. The question the list
  answers is "what is the system doing now", which is Home's, and it is empty
  most of the time. Direction A, which the maintainer chose, stays as it is:
  banner, one large card, up next, four tiles, in that order. The list is an
  addition of the same kind as spec 051's compact rows for further claims,
  and is absent when nothing is blocked.
- **Three, then a button** *(agent's call)*. On 2026-12-07 one red `main`
  blocked 20 issues (spec 282 section 1). Twenty rows would put the tiles
  several screens down on a phone. Every entry is still one press away, so an
  issue can always be found.
- **The count's wording** *(agent's call)*. `blocks` counts the issue's
  blocks on main, the running one included, and a wait for the test board
  does not add to it (`firmwareBlock` in the chain machine). So an entry that
  waits for the board can carry 0, or the count of earlier blocks. "n blocks
  on main" is true in each case; "block n" would not be. The bound of three
  (`MAX_BLOCKS`) is not in the snapshot and is not shown.
- **The text of the wait** is close to the comment the chain writes on the
  issue ("waits for check … to be green on origin/main"), so both read as the
  same thing.
- **Spec 060 section 2 and spec 282 section 2 get no mark.** Each says that
  it leaves the screen to a later spec, and that stays true.

## 5. Interfaces and files

The implementation changes these files:

- `console/src/shared/api/types.ts`: `ConsoleState` gains the optional
  `blocked`, an array of `{ issue, title, track, pr, since, kind, waits_on,
  blocks, ended_at? }` as the `console-state` schema describes it (AC-1 to
  AC-4).
- `console/src/pages/home/Home.tsx`: the section (AC-1 to AC-5). The build
  may put it in a file of its own under `console/src/pages/home/`.
- `console/src/app/styles.css`: the classes the design of section 6 needs,
  from the existing tokens (AC-6).
- `console/test/fixtures.ts`: snapshots with blocked entries: one entry of
  each kind, more than three, an ended one, one with an empty title, and one
  with the long path of AC-6. The default `snapshot` gains no `blocked`, so
  the existing Home tests also cover AC-2's missing list.
- `console/test/fixtures.test.ts`: the new snapshots are valid
  `console-state` documents.
- `console/test/screens.test.tsx`: the tests of AC-1 to AC-5 and AC-7.
- `console/test/viewport.test.ts`: the tests of AC-6 and the order of AC-1 in
  the built app.

The tests were searched for spec 051's and spec 221's criteria, for
the Home page's file name, and for Home's labels. None holds an assertion this change makes
false: a snapshot without blocked entries renders as before. The test files
above only gain tests.

Not changed: the scheduler's snapshot builder and its tests, the
console-state schema, the console's API and stack, the console's Vitest
configuration, and every design directory on main. No file this spec has
the implementation change matches the sensitive-path list.

## 6. UI design

Screens: home-blocked

The design stage (spec 029) produces `design/` beside this spec: one story
file, its renders at mobile, tablet and desktop, and a `flow.md`. The stories
import the shell, the components and the fixture snapshot from spec 051's
design kit, as spec 221's design does. They add no token and no colour and
change no file of an earlier design.

**Stories of home-blocked**

| Story | What it shows |
| --- | --- |
| Default | Home with two running claims and three blocked PRs, one of each kind, the `paths` one waiting for several long paths, the board one without a count (AC-1, AC-3) |
| Many | Five blocked PRs, three shown, with **Show all 5** (AC-5) |
| ManyExpanded | The same five, all shown, with **Show fewer** (AC-5) |
| EndedWhileIdle | Nothing running, one blocked PR whose block has ended, and one with an empty title that still waits (AC-1, AC-3, AC-4) |

Home with nothing blocked is spec 051's and spec 221's design, unchanged, and
gets no story. Loading keeps its skeleton, which shows no block for the list.

**Flow**

```
Home ── Blocked PRs ──┬── #<issue> ────── the issue on GitHub, new tab
                      ├── PR #<n> ─────── the pull request on GitHub, new tab
                      └── Show all <n> ⇄ Show fewer (in place, more than three)
```

**What the design decides**, within AC-1's order and the tokens: where the
section sits beside or under Up next from 720px and from 1200px, how an
entry's parts are arranged at each width, whether the track is a badge, how
an ended entry is told apart from a waiting one (never by colour alone), and
how `waits_on` is set so that a path reads as a path and wraps. A blocked PR
ends by itself and asks nothing of the maintainer, so the section must look
quieter than the open-questions banner and does not use the danger colours.

**Component mapping**

| Design piece | In the app |
| --- | --- |
| The section and its entries | `pages/home`, beside `OtherClaims` and `UpNext` |
| Card, section head, badge, button, link | the existing classes `c-card`, `c-section-head`, `c-badge`, `c-btn`, `c-link` |
| Times | `when` and `ago` of `shared/lib/format` |

**Interaction notes.** The button is a native `button`, so Enter and Space
work, and focus stays on it when the list grows or shrinks. The section is
not a live region: a block that starts or ends between polls changes the list
without an announcement.

## 7. Verification

- `pnpm test:affected` passes. A path under `console/` makes it run the whole
  suite, which runs the console package's `test`, `typecheck` and `lint`
  scripts through the scheduler's console-package test (spec 051 section 6).
- AC-1: a test renders Home with one entry of each kind and asserts the
  section's label, the count and the entries' order, and again with no
  running claim. The viewport test asserts at each width that the section
  comes after the running card and before the tiles in document order.
- AC-2: the existing Home tests pass unchanged (no `blocked`), and a test
  with `blocked: []` and one without the list assert that no "Blocked PRs"
  heading exists.
- AC-3: tests assert the text of each kind, both links' addresses and their
  new tab, `since <when> (<ago>)`, the count at 0, 1 and 2, and an entry with
  an empty title.
- AC-4: a test with and without `ended_at`.
- AC-5: tests with three entries (no button) and five (three shown, all five
  after a press, three after another, `aria-expanded` each time), and one
  where a second snapshot arrives while the list is expanded.
- AC-6: the viewport test at the three widths, short and expanded.
- AC-7: a test that makes the API fail after the first answer and asserts the
  entries are still shown and the button still works; one with a stale
  snapshot asserts the entries are shown.
- The web-ui review reads the section against the renders of section 6 at the
  three viewports.

## 8. Open decisions

None.
