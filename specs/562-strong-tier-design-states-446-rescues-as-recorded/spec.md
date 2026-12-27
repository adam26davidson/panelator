# 562. The strong-tier spend design states issue #446's fix rescues as the event store records them

Status: written 2026-12-27 for issue #1731. This spec comes from its parent design,
so it needs no maintainer approval (delivery-system design section 11). It
marks no text of another spec. Its implementation PR changes the wording of
two passages of `docs/designs/strong-tier-spend-per-merged-issue.md`, as
section 4 here gives them. The design's decisions and its children stay as they are.
Class: tooling. Domain: backend *(agent's call, as in
[spec 225](../225-rig-relay-peer-in-milestone-2/spec.md): the work is text in
one design about the scheduler's spend; it changes no code, no workflow and no
screen)*.
Parent: docs/designs/strong-tier-spend-per-merged-issue.md
Derives from: [strong-tier spend per merged issue](../../docs/designs/strong-tier-spend-per-merged-issue.md)
section 2 ("Rescues (candidate 4)" and the table "What each stage and model
used of each window") and section 3 ("No tier or model changes");
[spec 424](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md)
section 1, "What the records show (spec stage's reading, 2026-12-24)".

## 1. Goal

A later reader of the design, such as a reflection agent sizing candidate 4,
finds in section 2 what the event store shows for issue #446's fix rescues:
six runs, $10.72, the `hil` tests they worked on, and a green main. The
reader no longer finds seven runs, $13.00, issue #995's failing tests and a
red main.

### What the records show (spec stage's reading, 2026-12-27)

Source: `events/2026-12.jsonl` in the scheduler's state directory, read on
2026-12-27: the `run.ended` events whose run id ends in `-rescue`, and the
`hil.result` and `chain.transition` events of issue #446, between
2026-12-14 12:00Z and 2026-12-15 08:40Z (the design's measured period).
Costs are each run's `cost_usd`. Every sum below is of the unrounded costs.

| Run id | Window (the design's) | Outcome | Cost | What started it |
|---|---|---|---|---|
| `446-fix-1-20261214T143416-rescue` | first | failed | $1.45 | the fix round after the implement stage; no check result yet |
| `531-fix-1-20261214T174948-rescue` | second | ok | $2.28 | issue #531's chain |
| `446-fix-1-20261214T174947-rescue` | second | ok | $1.40 | a later fix round of the same chain; no check result yet |
| `446-fix-1-20261214T193804-rescue` | second | ok | $2.20 | `hil` failure of head 70ebc7aa at 19:38:00Z: `reset-relay` |
| `446-fix-1-20261214T201847-rescue` | second | failed (the session limit of 20:23Z) | $2.72 | `hil` failure of head 2ac0085d at 20:18:41Z: `provision-claim-push` |
| `446-fix-1-20261214T224029-rescue` | third | failed | $2.58 | the same failure, resumed when the window opened at 22:40Z |
| `446-fix-1-20261214T230532-rescue` | third | ok | $0.37 | the same failure |

The issue's three findings hold, and its suspected cause is the right one:

- **The count and the cost.** Issue #446 has six rescue runs, which cost $10.72.
  Three of them ended `failed`, for $6.74. Its second window holds three runs
  ($6.32), not four ($8.60). The fourth run of that window is issue #531's, which
  started one second after #446's at 17:49Z. Seven runs and $13.00 are the
  Fable fix rescues of all issues in the three windows. The design's table
  counts exactly that: its "Fable fix rescue" column reads $1.45, $8.60 (4 runs)
  and $2.95 (2 runs), and each of those figures is right. The table is not
  wrong. The paragraph below it is, because it reads the column as issue #446's.
- **The failing tests.** The four rescues after #446's first `hil.result` worked
  on two failures. One was `reset-relay` (head 70ebc7aa). The other three worked on
  `provision-claim-push` (head 2ac0085d), the test of #446's own subject. That
  test went on to fail on the issue's next three heads (1f8f890b, 24a46a50 and
  03a552f9, from 12-14 23:11Z to 12-15 14:57Z), after the last rescue. No
  `hil.result` of #446 names `relay-traffic` or `relay-reconnect`. Spec 424
  section 1 places those two failures on issue #995's head 8489c2ab on 12-13
  22:58Z, which is issue #1141's evidence.
- **Main was green.** The event store's `hil.result` events of main and of its
  scheduled soak run pass at 12-14 12:37Z and 14:15Z. Spec 424 section 1 read
  the workflow's runs on GitHub: a `push` run failed at 07:22Z, and the push runs
  of 12:19Z and 19:49Z and the scheduled run of 14:14Z passed. So at each of
  #446's failures, main's latest completed `hil` run had passed.

One more passage rests on the same misreading. Section 3 ("No tier or model
changes") says "the rescues on the `hil` flake cost $11.55". That figure is the
column's second and third windows ($8.60 and $2.95). Of it, issue #446's runs
are $9.27 and issue #531's are $2.28. The records show #446's runs worked on no
failure that main shared. They are no flake. The $11.55 stays, because section
3's sum is an upper bound of what the four children can remove, and the bound
and the decision drawn from it ("No tier or model changes") are unchanged. Only
its description changes.

Spec 424 section 1 also gives two part-sums for #446: $2.85 for the first two
runs and $7.87 for the other four. Those add the rounded run costs. From the
unrounded costs they are $2.86 and $7.86. The corrected paragraph gives no part-sum, so
it agrees with spec 424 wherever both state a figure. This spec does not mark
spec 424 for one cent.

### The fix

This is text only, in the implementation PR. The paragraph "Rescues (candidate 4)" of
section 2 is replaced by the paragraph of section 4 here. That paragraph opens
with a dated note that points to spec 424 section 1 and to this spec. The
sentence of section 3 about the rescues names whose rescues the $11.55 holds.
The table, the rest of the design and its `## Children` are not changed. The
last sentence of the paragraph, about spec 060's reach, stays word for word. It
describes the scheduler on 2026-12-15, as the rest of section 2 does, and spec
424 has since changed that reach on `main`.

## 2. Out of scope

- **The table of section 2.** Its figures are right, as section 1 shows.
- **The design's decisions, section 4's four parts and its `## Children`**,
  apart from this spec's own bullet, which the spec PR adds.
- **Spec 424.** Its reading is cited, not changed. Its rule already rests on
  the corrected reading.
- **The other figures of section 2** (re-review, plan runs, window planning).
  The issue names none of them. The figures of #446 in the window-planning
  paragraph ("#446 fix rescue $2.72", "#446 review $2.79") match the records.
- **The section 3 sum ($47.50) and the hourly figures** that follow it.
- Any file under `tools/`, `agents/`, `.github/`, `firmware/`, `backend/` or
  `web/`, the top designs, `docs/design-tree.md` and `docs/charter.md`.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as
text.

- AC-1. **The rescues paragraph states the records.** Given
  `docs/designs/strong-tier-spend-per-merged-issue.md`, when an agent reads
  section 2, then the paragraph that begins "**Rescues (candidate 4).**" is
  the paragraph of section 4 here, word for word. It names six runs and
  $10.72 for issue #446. It names `reset-relay` and `provision-claim-push` as the
  failures the rescues worked on, and says that main's latest completed `hil` run
  had passed at each failure. Its note points to spec 424 section 1. The paragraph
  no longer says "$13.00 in seven runs", and it no longer gives `relay-traffic` and
  `relay-reconnect` as #446's failures.
- AC-2. **Section 3 names whose rescues its figure holds.** Given the same
  file, when an agent reads section 3's paragraph "**No tier or model
  changes.**", then the clause about the rescues is the one section 4 here
  gives. It says $11.55 and splits it into issue #446's $9.27 and issue #531's
  $2.28, and it no longer calls them the rescues on the `hil` flake. The rest of
  that paragraph is as `main` has it.
- AC-3. **Nothing else changes.** Given the implementation PR's diff, then it
  touches only `docs/designs/strong-tier-spend-per-merged-issue.md`. Its removed
  and added lines all lie in the two passages of AC-1 and AC-2. The section 2
  table, the `## Children` section and every other line are as `main` has them.
  It changes no text marked `(maintainer answer, question #<id>)`.
- AC-4. **The documentation checks pass.** Given the change, when
  `pnpm test:docs` runs from the repository root, then it passes. The diff is
  documentation only (`AGENTS.md`), and the design-tree check still accepts
  the design and this spec.

## 4. Interfaces and files

No code, schema, workflow or prompt changes. The implementation PR edits one
file, `docs/designs/strong-tier-spend-per-merged-issue.md`.

**Section 2, the paragraph "Rescues (candidate 4)"** (AC-1). The
implementation replaces the nine lines that begin
`**Rescues (candidate 4).** Issue #446's Fable fix rescues took $1.45 in the`
and end with the line that closes the paragraph, "(`required_checks`, today
`test`); `hil` is neither.", with these lines:

```
**Rescues (candidate 4).** *(Corrected 2026-12-27 by
[spec 562](../../specs/562-strong-tier-design-states-446-rescues-as-recorded/spec.md)
from the reading of
[spec 424](../../specs/424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md)
section 1. The text of 2026-12-15 counted issue #531's rescue in the second
window as #446's, named the tests that failed on issue #995's head and called
main's `hil` run failing.)* The table's "Fable fix rescue" column counts the
rescues of every issue: its second window holds three runs of issue #446
($6.32) and one of issue #531 ($2.28). Issue #446's Fable fix rescues took
$1.45 in the first window, $6.32 in the second and $2.95 in the third,
$10.72 in six runs, of which three ended `failed` ($6.74). The first two
ended before the issue's first `hil.result` event (19:38Z). The other four
worked on the `hil` check's failures of its pull request: one on
`reset-relay` (head 70ebc7aa) and three on `provision-claim-push` (head
2ac0085d), the test of #446's own subject, which went on to fail on the
issue's next three heads. At each of these failures main's latest completed
`hil` run had passed. The `relay-traffic` and `relay-reconnect` failures that
issue #1141 shows on heads whose diffs do not touch the relay path were on
issue #995's head, not #446's. Spec 060 blocks a chain instead of spending
fixes when main is red on the same check, but only on the spec and design
tracks and only for the checks whose state on main the scheduler keeps
(`required_checks`, today `test`); `hil` is neither.
```

**Section 3, the paragraph "No tier or model changes"** (AC-2). The
implementation replaces the two lines

```
the plan runs' $17.46 saves about $9; the rescues on the `hil` flake cost
$11.55; and the runs the limits cut cost $8.97, which the window plan already
```

with these lines:

```
the plan runs' $17.46 saves about $9; the fix rescues cost $11.55 (issue
#446's $9.27, which section 2 finds spent on no check failure main shared, and
issue #531's $2.28); and the runs the limits cut cost $8.97, which the window
plan already
```

The next line, `saves. That is $47.50 of $137.18, ...`, stays as it is.

The spec PR itself adds
`specs/562-strong-tier-design-states-446-rescues-as-recorded/spec.md` and
lists it under `## Children` in
`docs/designs/strong-tier-spend-per-merged-issue.md`.

No test reads the design's text outside its `## Children`. A search of the
repository for the design's file name, for `$13.00`, for `11.55` and for
`relay-traffic` beside `relay-reconnect` finds the design, specs and test
fixtures of the HIL suite, and no test that asserts either passage. The
design-tree check reads the `## Children` section, which the spec PR changes
and the implementation does not.

The edited file is not a sensitive path, so the ordinary review applies to
the implementation PR. This spec plans no change to the charter, to a
protected maintainer decision, to the sensitive-path list, to the security
review criteria or instructions, or to what decides that a sensitive diff
gets the security review, that both reviews must approve, or that a
sensitive path must be listed in the spec. It adds, moves and reclassifies
no persistent data store.

## 5. Verification

- The review reads section 2 and section 3 of the design at the implementation
  PR's head against the two blocks of section 4 here (AC-1, AC-2). It reads
  the PR's list of changed files and its diff against AC-3. The list holds the one
  file, and every removed or added line lies in the two passages.
- The review checks the figures of the new text against section 1's table:
  $1.45 + $6.32 + $2.95 = $10.72; $6.32 + $2.28 = $8.60, the table's second
  window; $6.32 + $2.95 = $9.27; $9.27 + $2.28 = $11.55; the failed runs
  $1.45 + $2.72 + $2.58 = $6.74 (unrounded: $6.742).
- `pnpm test:docs` passes from the repository root, which CI's required
  `test` check runs on a documentation-only pull request (AC-4). The
  implement stage reports its output in the PR's description.

## 6. Open decisions

None.
