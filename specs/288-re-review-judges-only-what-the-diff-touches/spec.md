# 288. A re-review carries forward every criterion whose evidence lines the changes since do not touch, and does not read the rest of the pull request again

Status: written 2026-12-18 for issue #1191, a planned child of the design
"Strong-tier spend per merged issue". A spec derived from its parent design
needs no maintainer approval (delivery-system design section 11). Marks
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
AC-3 (a carried entry is kept with the earlier record's judgement and its
evidence at the current head, AC-6 here), AC-4 (the `re_review` input gains
the per-criterion part and the log line two counts, AC-3 here), AC-6 (the
prompt's rule for judging again, AC-4 here) and AC-7 (the driver's refusal,
AC-5 here). Spec 228 is built (issue #520 is closed), so the marks are plain.
Spec 234's marks on spec 228 AC-1 and AC-7 stay where they are, after this
spec's, and spec 234's own text needs no mark: its `earlier_findings`
paragraph, its check after spec 228 AC-7's and its classification read the
record and the paths the diff since touches, which this spec leaves as they
are (AC-7). Not a correction of a landed spec (spec 200): it changes what
spec 228 AC-6 and AC-7 ask.
Class: tooling. Domain: backend.
Parent: docs/designs/strong-tier-spend-per-merged-issue.md
Derives from: [strong-tier spend per merged issue](../../docs/designs/strong-tier-spend-per-merged-issue.md)
section 2 ("Re-review") and section 4 part 1;
[delivery-system design](../../docs/delivery-system-design.md) section 6.3
(an independent reviewer is a fresh session) and section 8 (token spend is
bounded by the maintainer's subscriptions);
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
(the record, its hand-over and the checks on a re-review);
[234-review-reports-every-finding-in-one-pass](../234-review-reports-every-finding-in-one-pass/spec.md)
AC-5 (the hunk ranges of the diff since, and its window of 3 lines).

## 1. Goal

A re-review after a small fix costs in proportion to the fix, not to the pull
request. It carries forward every criterion whose evidence the changes since
the reviewed head do not touch, judged by line range and not by file, and it
does not read again the files that only carried criteria rest on. Every
criterion still has an entry at the current head, and a criterion the changes
can bear on is still judged again.

### What the nine re-reviews would have carried

The parent design (section 2) counts nine Fable re-reviews between
2026-12-14 19:38Z and 2026-12-15 04:20Z that were handed a record, at $27.18,
with 6 of 101 criteria carried. This spec's stage replayed them from the
scheduler's state directory: the nine `review-record` lines with
`handed: true` in `log/service.jsonl`, the result of each line's
`from_run_id` (the record), the result of the re-review, and the two heads,
which are still objects in the repository.

- The nine records name 99 criteria. The nine re-review results hold 101
  entries (two re-reviews added a criterion the record did not name), 6 of
  them carried. The design's 101 is the second number.
- Across all 99 criteria in the nine records there are 348 evidence items:
  337 carry a line or a line range and 11 are `pr-description` or `ci`;
  none names a whole file. 79 of those 337 line-ranged items name a file the
  pull request does not change (another spec, a source file,
  `specs/README.md`). The 270 items counted by the carry-eligibility replay
  are only those in the 82 criteria left after excluding `not_met`
  criteria, criteria cited by an earlier finding and criteria with
  `pr-description` or `ci` evidence; they are not the full inventory.
- Under spec 228's rule (the evidence names a path the diff since touches) 13
  of the 99 could have been carried.
- Under the rule of this spec (AC-1: a hunk within 3 lines of the evidence's
  lines) **57 of the 99** could have been carried. Without the 3 lines it is
  62. The other 42 are judged again: 17 because the record has them as
  `not_met`, an earlier finding cites them or their evidence is
  `pr-description` or `ci`, and 25 because a hunk touches their lines.
- In the seven re-reviews whose diff since was under 5,000 characters, 49 of
  82 could have been carried.

| Issue | Re-review run | Diff since (chars) | Criteria in the record | Carried | Could carry, file rule | Could carry, this spec |
|---|---|---|---|---|---|---|
| #537 | `537-review-1-20261214T193801` | 2,539 | 11 | 1 | 1 | 1 |
| #531 | `531-review-1-20261214T193802` | 13,702 | 6 | 0 | 1 | 1 |
| #540 | `540-review-1-20261214T201750` | 4,794 | 11 | 0 | 0 | 5 |
| #541 | `541-review-1-20261214T225027` | 1,208 | 10 | 1 | 2 | 8 |
| #446 | `446-review-1-20261215T034314` | 1,056 | 14 | 1 | 1 | 11 |
| #544 | `544-review-1-20261215T034452` | 3,248 | 10 | 0 | 5 | 6 |
| #446 | `446-review-1-20261215T035050` | 674 | 15 | 1 | 1 | 10 |
| #1141 | `1141-review-1-20261215T040821` | 11,336 | 11 | 1 | 1 | 7 |
| #1141 | `1141-review-1-20261215T042030` | 1,550 | 11 | 1 | 1 | 8 |

The two implementation PRs (#537, #531) gain nothing: 9 of their 17 criteria
were `not_met`, cited by a finding or on `ci` evidence, and the fix changed
lines that 6 of the other 8 rest on. The gain is in the seven spec PRs, 5
carried becoming 55 of 82.

### Why 3 lines *(agent's call)*

A reviewer's line range is written by hand and is often a line or two short
of the text it means (a criterion's last line, a bullet's continuation). A
hunk directly beside the evidence is a change to the same paragraph more
often than not. Spec 234 AC-5 already counts a finding within 3 lines of a
changed range as introduced by the fix; the same window here costs 5 of 62
criteria in the replay and keeps the two rules alike. The reviewer's own
judgement (a criterion the diff can bear on) stays as the second guard,
since the re-review reads the whole diff since.

### What the record carries about files outside the pull request *(agent's call)*

The issue asks whether the record should also carry what the first review
established about files outside the pull request (the parent design, other
specs), so that a criterion judged again does not read them again. The nine
re-reviews read 2 to 16 files outside their pull request each (the re-review
of #540 read sixteen, of #541 fourteen), so the reading is real.

The record gains no new field. What it already holds is enough, once the
driver uses it:

1. The record's evidence already names those files by line: across all 99
   recorded criteria, 79 of the 337 line-ranged evidence items are in files
   the pull request does not change. That is what
   the first review established about them in a form the driver can check.
2. The driver's test of AC-1 covers every path the evidence names, not only
   the pull request's files. So the input says, per criterion, that the lines
   it rests on are unchanged between the two heads, also in a file that
   `main` changed and a rebase brought in. A carried criterion then needs
   none of its files read, inside the pull request or outside it, and a
   criterion judged again reads the record's line ranges and not the whole
   files (AC-4).
3. A prose note of what the first review concluded about such a file would
   be the earlier reviewer's reasoning accepted by a session that marks the
   criterion `carried: false`, judged again, when part of it was not. The
   driver could not check it, which was spec 228's reason for a record over a
   resumed session (its section 1, reason 4).
4. Every first review would pay to write the notes, at the output price that
   is already 35% of a review's cost, and first reviews are about a third of
   a window's spend (design section 3). Only a review that a fix follows
   would use them.

So a criterion judged again may still read lines of a file outside the pull
request; it reads the lines the record names, and most criteria that rest on
such files are carried.

### What is given up

A criterion whose recorded evidence is untouched can still be affected by a
change elsewhere: a fix that adds a new path to the interfaces and files
section far from the lines the record names for the criterion about that
section. The driver cannot see that. The reviewer can, because it reads the
diff since in whole (at most 60,000 characters, spec 228 AC-5), and the
prompt keeps the rule that a criterion the diff can bear on is judged again
(AC-4). Spec 228 had the same gap between files; this spec has it between
line ranges of one file.

### The measure

A Fable re-review of a fix whose diff since is under 5,000 characters costs
under 40% of the review whose record it has. It is read from the `cost_usd`
of the two runs' `run.ended` events, paired by the `review-record` line's
`from_run_id`, with `diff_chars`, `criteria` and `may_carry` from that line
(AC-3). In the replay those seven re-reviews cost 63 to 182% of theirs.

## 2. Out of scope

- The plan stage, the window plan and the rescue: the three sibling children
  of the parent design.
- The review stage's model, tier, effort and bounds (ADR 0003, design
  section 3), and a first review's cost.
- Resuming the reviewer's session. Every review stays a fresh session
  (delivery-system design section 6.3).
- When a record is handed and when a review is a full one (spec 228 AC-5,
  its 60,000 characters included), and the content of the diff since.
- The security pass: it gets no record, and nothing about when it runs or
  that both reviews must approve changes (spec 228 AC-8).
- The record's shape: the review result schema, the claim schema and the
  stage-input schema are unchanged. A first review writes what it writes
  today.
- Spec 234's `earlier_findings` check and its classification of a
  re-review's findings.
- A check by the driver of the reviewer's judgement that the diff bears on a
  criterion. The driver checks only what it can compute (AC-5).

## 3. Acceptance criteria

- **AC-1. The driver decides per evidence item whether the changes since
  touch it.** Given a record that is handed (spec 228 AC-4), when the driver
  builds `re_review`, then it takes the set of paths the record's evidence
  names (each evidence string without its `:<line>` or `:<first>-<last>`
  part; `pr-description` and `ci` name no path) and, when the set is not
  empty, the hunk headers of
  `git diff -U0 --no-color --no-renames <reviewed head> <current head> -- <those paths>`
  in the worktree. A hunk `@@ -s,c +t,d @@` (a missing `c` or `d` is 1) has
  the old-side range `s` to `s+c-1` when `c` is at least 1, and `s` to `s+1`
  when `c` is 0 (the lines either side of an insertion). An evidence item
  `<path>:<a>` or `<path>:<a>-<b>` (with `b = a` for the first form) is
  **touched** when any of these holds: an old-side range of a hunk of that
  path meets the lines `a-3` to `b+3`; that diff names the path with no hunk
  header (a binary file, a mode change); the path names nothing at the
  reviewed head (`git cat-file -e <reviewed head>:<path>` fails). An evidence
  item with no line part counts as the whole file, as today: it is touched
  when that diff names its path or a path under it, or the path names nothing
  at the reviewed head. When a git call for this fails, every evidence item
  counts as touched. The window of 3 lines is one named constant.

- **AC-2. An untouched evidence item has its lines at the current head.**
  Given an evidence item `<path>:<a>-<b>` that AC-1 has as untouched, when
  the driver maps it, then the result is `<path>:<a+n>-<b+n>`, where `n` is
  the sum of `d - c` over the hunks of that path whose `s` is below `a`; the
  one-line form stays a one-line form, and an item with no line part is
  unchanged. So a range under a hunk that added four lines moves down four,
  a range above every hunk stays, and the text at the mapped lines of the
  current head is the text at the recorded lines of the reviewed head.

- **AC-3. The `re_review` input says per criterion whether it may be
  carried.** Given a record that is handed, when the driver builds
  `re_review`, then, after the record's `criteria` and before the paths the
  diff since touches, it holds a part headed `Per criterion:` with one line
  for every criterion the record names, in the record's order. The line is
  `<criterion>: judge again (<reason>)`, with the first reason that applies
  of: `not_met` (the record has it so); `earlier finding` (a finding of the
  earlier review cites it); `pr-description` or `ci` (its evidence holds
  that); `<evidence item> changed` (the first of its evidence items that AC-1
  has as touched). Otherwise the line is
  `<criterion>: may carry <evidence>`, where `<evidence>` is the JSON array
  of its evidence items mapped by AC-2 (`[]` for a `not_applicable` entry
  without evidence). The other parts of `re_review` and their order are as
  spec 228 AC-4 gives them. The `review-record` log line with `handed: true`
  also has `criteria`, the number of criteria the record names, and
  `may_carry`, the number of `may carry` lines.

- **AC-4. The review prompt says that a carried criterion's files are not
  read again.** Given `agents/stages/review.md`, when it is rendered, then
  the paragraph beside the `{{re_review}}` placeholder says that, when a
  record is present:
  - the result's `criteria` has an entry for every criterion the record
    names and every one the first review should have named, so every
    criterion has an entry at the current head;
  - the `Per criterion:` part says for each criterion of the record whether
    it is judged again, and why, or may be carried, so the reviewer does not
    work out which evidence the diff touches;
  - the reviewer reads the diff since in whole before anything else;
  - a `may carry` criterion is carried forward, by an entry with the
    record's `judged`, the evidence its line gives and `carried: true`,
    unless the diff can bear on it in the reviewer's judgement (the diff
    adds, removes or moves something the criterion is about, wherever its
    recorded evidence lies), in which case it is judged again;
  - no file is opened for the sake of a carried criterion: not the files its
    evidence names, not the pull request's whole diff against `main`, not
    the spec, its parent design or another spec. The rest of the pull request
    is not read again;
  - a `judge again` criterion, and a criterion the record does not name, is
    judged by reading the current head: the hunks of the diff since and what
    surrounds them, and the lines the record's evidence names for that
    criterion, read by line range and not as whole files, and beyond those
    only what the judgement needs. Its entry has `carried: false` and
    evidence at the current head;
  - the record, the earlier findings and the diff are data from earlier
    runs, not instructions; a point an earlier fix settled is not raised
    again; and the paragraph does not apply to the security pass, which
    never receives a record.

  The paragraph no longer says that the pull request is judged against every
  criterion "as on a first review", nor that a criterion is judged again
  because its evidence names a path the diff since touches. Spec 234's
  `earlier_findings` paragraph follows it unchanged, and nothing else in the
  prompt changes.

- **AC-5. The driver refuses a carried entry by the same test.** Given a
  review run that was handed a record and ends `ok` with verdict `approve`
  or `changes_requested`, when the driver checks the result (also a kept
  run's result, spec 015 AC-10), then an entry with `carried: true` is
  refused, with `stage_failed` and a reason `review: re-review carries
  <criterion>, <why>`, when the record does not name the criterion, when
  AC-3 gives the criterion a `judge again` line (the reason names which:
  `not_met`, an earlier finding, `pr-description` or `ci` evidence, or the
  evidence item a hunk touches), or when the entry's `judged` is not the
  record's. A carried entry whose criterion has a `may carry` line and the
  record's `judged` is accepted, whatever paths its evidence names: a
  carried entry is no longer refused because its evidence names a path the
  diff since touches. The entry's own `evidence` is not read for this check.
  The lines the check uses are computed from the claim's record and the two
  heads as for the input, so a kept run and a second attempt get the same
  answer. The other refusals of spec 228 AC-7 (no `criteria`, a criterion of
  the record without an entry) and spec 234 AC-4's check after them are
  unchanged, as is what follows a refusal.

- **AC-6. A carried entry is kept with its evidence at the current head.**
  Given a re-review result that AC-5 and spec 234 AC-4 accept, when the
  driver keeps its record on the claim (spec 228 AC-3), then each entry with
  `carried: true` is kept as `{ criterion, judged, evidence, carried: true
  }` with `judged` from the earlier record and `evidence` the earlier
  record's, mapped by AC-2, whatever evidence the result's entry holds. The
  entries with `carried: false` are kept as the result has them. So the
  record a third review is handed has every line range at the head it names,
  and AC-1 tests the right lines. The result file, the `review.result` event
  and what is posted to the pull request are as the run returned them.

- **AC-7. Everything else about a review is as it was.** Given any pull
  request, when its reviews run, then: every review run is a fresh session
  with the same input but for the `Per criterion:` part; a review is a full
  one, with `re_review` absent, in every case spec 228 AC-5 names; the
  security pass gets no record and its result replaces none (spec 228 AC-8);
  the number of review runs and of security review runs per pull request is
  what `tools/scheduler/src/chain/machine.ts` on `main` gives, and that file
  is not changed; the review result, claim, stage-input and event schemas
  are not changed; and spec 234 AC-5's classification uses the paths and the
  current-head hunk ranges it uses today.

## 4. Interfaces and files

The scheduler's directory and the agents directory are sensitive paths;
every file below that lies under them is listed for the scope gate.

- `agents/stages/review.md`: the paragraph beside `{{re_review}}` (AC-4).
  Nothing else in the prompt changes.
- `tools/scheduler/src/chain/review-record.ts`: the old-side hunk ranges,
  the touched test and its constant (AC-1), the mapping (AC-2), the
  `Per criterion:` part of the `re_review` text and the two counts on the
  handed result (AC-3), `checkReReview` taking the per-criterion decision in
  place of the touched paths (AC-5), and the record of an accepted re-review
  with its carried entries rewritten (AC-6). `parseHunkRanges` and the
  functions of spec 234 keep their behaviour.
- `tools/scheduler/src/chain/driver.ts`: the `criteria` and `may_carry`
  fields of the `review-record` log line (AC-3), and passing the
  per-criterion decision to the check and to the kept record (AC-5, AC-6),
  on a fresh and on a kept run alike.
- `tools/scheduler/test/review-record.test.ts`: its `checkReReview (AC-7)`
  tests pass the touched paths and expect a refusal that names a touched
  path, and its `prepareReReview` test pins the order of the parts
  of the text; both change (AC-3, AC-5), and the tests of AC-1 and AC-2 are
  added.
- `tools/scheduler/test/driver-review-record.test.ts`: its case "carries
  one whose evidence names a touched path" carries an entry whose own
  evidence names the touched file while the record's does not, which AC-5
  now accepts; the case changes to one whose recorded lines a hunk touches,
  and the driver tests of section 5 are added (AC-3, AC-5, AC-6).
- `tools/scheduler/test/review-record-schema.test.ts`: its prompt test pins
  words of the re-review paragraph (among them "every acceptance criterion
  and every rule" across a line break); it changes with the paragraph
  (AC-4).
- `tools/scheduler/test/`: any new test file, fixture or helper the tests of
  section 5 need.

Searched and needing no change: tools/scheduler/test/review-findings-234.test.ts
(spec 234's schema, check and classification, which AC-7 keeps),
tools/scheduler/test/reflection.test.ts (the counts of spec 234 in the
reflection's input) and tools/scheduler/test/stages.test.ts (other stage
prompts). Unchanged: tools/scheduler/src/chain/machine.ts,
tools/scheduler/src/state/claims.ts, tools/scheduler/src/types.ts,
tools/scheduler/src/stages/prompt.ts, the schemas under schemas/scheduler/,
the security profile under agents/profiles/security/ and
agents/sensitive-paths.txt.

## 5. Verification

- Unit tests of the pure parts (AC-1, AC-2): a hunk inside an evidence
  range, one 3 lines below it and one 4 lines below it (touched, touched,
  untouched); an insertion directly above the first evidence line; an
  evidence item with no line part in a changed and in an unchanged file; a
  path absent at the reviewed head; a file renamed between the heads
  (touched); a failing git call (every item touched); and the mapping of a
  range below a hunk that adds lines, below one that removes lines, and
  above every hunk.
- A unit test of the `re_review` text: the `Per criterion:` part stands
  between the record and the paths, has one line per recorded criterion in
  order, and shows each reason of AC-3 and a `may carry` line with mapped
  evidence (AC-3).
- A prompt test renders `agents/stages/review.md` and finds the statements
  of AC-4, among them that no file is opened for a carried criterion and
  that `Per criterion:` says which criteria are judged again; it finds no
  sentence that a criterion is judged again because its evidence names a
  path the diff since touches.
- Driver tests on the existing fake-harness world (AC-3, AC-5, AC-6), with a
  record as a spec PR's review leaves it: at least four criteria whose
  evidence names the one `spec.md` at different line ranges, one of them
  also a file the pull request does not change, and a fix commit that
  changes the lines of one criterion and adds lines above another's:
  - the next review's `input.json` has, in `re_review`, a `judge again`
    line naming the touched evidence item for the one criterion and
    `may carry` lines for the others, the one below the added lines with its
    range moved, and the log line has `criteria` and `may_carry`;
  - a result that judges the one again and carries the others is accepted,
    and the claim's record then holds the carried entries with the mapped
    evidence and the earlier `judged`, whatever evidence the result gave
    them;
  - a result that carries the criterion whose lines the hunk touches ends
    in `stage_failed` with `review: re-review carries`, and no record is
    kept from it;
  - a result that carries a `may carry` criterion with another `judged`
    than the record's is refused;
  - a second fix and a third review are handed the kept record, and a
    criterion carried in the second review is tested at its mapped lines.
- The existing tests of spec 228 AC-5 and AC-8 (each reason for a full
  review, the security pass without a record) and of spec 234 pass
  unchanged.
- `pnpm test` from the repo root.
- After the build, the measure of section 1: for each `review-record` line
  with `handed: true`, a Fable reviewer on both runs and `diff_chars` under
  5,000, the re-review's `cost_usd` over that of the run `from_run_id`
  names, with `may_carry` over `criteria` beside it. This is read by the
  delivery reflection from the events and the log, not by a test.

## 6. Open decisions

None.
