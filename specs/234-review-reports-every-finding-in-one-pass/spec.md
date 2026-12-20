# 234. A review reports every finding in one pass, and a re-review's findings are counted as repeated, introduced by the fix, or late

Status: written 2026-12-12 for issue #496 (plan #494). A spec derived from its
parent design needs no maintainer approval (delivery-system design section 11).
Marks [026-event-store](../026-event-store/spec.md) AC-2 (the `review.result`
payload gains the counts of AC-6) and
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
AC-1 (the result gains a seventh field, AC-2 and AC-3 here) and AC-7 (a
re-review is also refused for its `earlier_findings`, AC-4 here); both specs
are built, so the marks are plain. Not a correction of a landed spec (spec 200):
the one-pass instruction, the `earlier_findings` field and the counts are
behaviour no landed criterion describes. The review criteria are not changed.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("Bottlenecks to delivery
speed must be periodically sought out, identified and eliminated");
[delivery-system design](../../docs/delivery-system-design.md) section 4 (the
review and fix loop), section 6.3 (an independent reviewer is a fresh session)
and section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design);
[001-scheduler-core](../001-scheduler-core/spec.md) section 6 (a finding cites
a criterion or rule; the review result, unchanged but for one optional field,
as spec 228 added `criteria`);
[026-event-store](../026-event-store/spec.md) AC-2 (the `review.result`
event);
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
(the record of the earlier review, the diff since and the paths it touches,
which this spec reuses).

## 1. Goal

A pull request needs fewer review rounds, because each review reports every
defect it can find in one result, and each re-review's event says whether its
findings are ones the fix introduced, ones an earlier review could already have
reported, or earlier ones the fix did not settle, so the next reflection can
tell which of the two causes the rounds come from.

### What the rounds look like today

Plan #494 counts findings per `changes_requested` round: #101's
implementation 7, 5, 7, then approve; #254 3, 1, 3; #255's spec PR 1, 2, 2, 1,
abandoned at $17.05 with nothing merged; #130 six `changes_requested` rounds.
Each round is a fresh review session ($2.43 to $4.54 on `claude-fable-5-2`), a
fix run and a verify of 12 to 57 minutes; review runs were 42% to 58% of each
finished issue's cost. `agents/stages/review.md` asks the reviewer to judge the
pull request against the criteria and to check that earlier problems are gone,
and since spec 228 to give a `criteria` entry for every criterion, but nowhere
asks it to report every defect it has found in that one result; and nothing
records whether a later round's findings sit on lines the fix changed.

### The fix

- The review prompt asks for one complete pass: every acceptance criterion,
  every numbered review criterion and every repository rule the diff can bear
  on, every defect found reported in this result (AC-1).
- A re-review says, for each finding of the earlier review, whether it is
  settled, in a new optional result field `earlier_findings` (AC-2, AC-3), and
  the driver refuses a re-review whose `earlier_findings` is incomplete or
  contradicts its findings (AC-4).
- The scheduler classifies each finding of a re-review as `repeated` (an
  earlier finding the re-review says is not settled), `introduced` (its cited
  line is on or next to a line the diff since the reviewed head changed),
  `late` (its cited line did not change, so the earlier review could have
  reported it) or `unclassified` (its file is not a file at the current head,
  such as the pull request's description) (AC-5), and puts the counts on the
  `review.result` event (AC-6) and in the reflection's issue timelines (AC-7).

The classification is derived by the scheduler, not reported by the reviewer:
the reviewer could not tell reliably which lines it saw before, and a derived
count cannot be talked into a lower value. It reuses spec 228's record and the
paths of its diff since; it needs one more `git diff` with no context lines.

## 2. Out of scope

- The review criteria (`agents/profiles/*/review-criteria.md`), as the issue
  says, and the security profile's files under `agents/profiles/security/`.
- The second step the counts are for: a fix-stage self-check against the cited
  criteria, or a different model for the fix stage. The next reflection
  proposes it from the counts.
- A metric of its own. The issue's signals (`changes_requested` verdicts per
  merged pull request, `rework_per_merge`, `cost_per_merged_issue_usd`,
  `post_merge_defects`) are read from existing metrics and from the counts in
  the event; a later metric change may add one.
- A first review, a rescue run's review, and the security pass get no
  classification: they have no record handed (spec 228 AC-4, AC-5, AC-8).
- Recording `review.result` only once per accepted run. The event is recorded
  where it is today, before spec 228's check; a refused run's event stays as
  it is today, now with its counts.
- The review stage's model, effort, bounds and history, and the chain's
  decisions (`tools/scheduler/src/chain/machine.ts`).

## 3. Acceptance criteria

- AC-1. **The review prompt asks for every finding in one pass.** Given
  `agents/stages/review.md`, when it is rendered, then before the result line
  it says: before writing the result, go through every acceptance criterion
  the pull request is judged against, every numbered criterion of the review
  criteria in the profile section, and every other repository rule the diff
  can bear on, and report in `findings_on_pr` every defect found, all in this
  one result; there is no limit on the number of findings, a finding is not
  held back for a later round, and a defect that this review could see and a
  later review reports costs a whole further round (a fix, a verify and
  another review). It says this applies to a first review and to a re-review
  alike, and that a re-review reports every defect at the current head,
  including one at lines the diff since did not touch. The paragraph changes
  no rule on what a finding is (it still cites a criterion or rule and gives a
  concrete scenario; style preferences are still not findings).

- AC-2. Amended by [353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md) AC-1: the fields sentence also names `spec_change` as the eighth field. **A re-review says whether each earlier finding is settled.** Given
  `agents/stages/review.md`, when it is rendered, then in a paragraph of its
  own after the re-review paragraph of spec 228 AC-6 it says: when a record is
  present and its earlier findings are not empty, the result's
  `earlier_findings` has exactly one entry for each finding of the record's
  `Earlier findings` list, `{ "finding": n, "settled": true | false }`, `n`
  being the finding's position in that list counting from 1; `settled` is true
  when the defect it names is gone at the current head, false when it is still
  there, and a finding with `settled: false` is reported again in
  `findings_on_pr` with the same criterion, at the file and line where the
  defect now is. Without a record, or with no earlier findings, the field is
  left out. The sentence that the result has exactly five fields names
  `criteria` as the sixth and `earlier_findings` as the seventh, and the result
  line shows `"earlier_findings": [{ "finding": 1, "settled": true }]`.

- AC-3. **The result schema accepts `earlier_findings` and nothing looser.**
  Given `schemas/scheduler/review-result.json`, when a result is validated,
  then `earlier_findings` is optional; when present it is an array of objects
  with exactly two fields, both required: `finding`, an integer of at least 1,
  and `settled`, a boolean. A result with an entry missing a field, with
  another field, with `finding: 0` or `finding: "1"`, or with `settled:
  "yes"`, fails validation; a result without the field, and every result valid
  today, still passes. The review result's type in
  `tools/scheduler/src/types.ts` gains `earlier_findings?: { finding: number;
  settled: boolean }[]`.

- AC-4. **The driver refuses an incomplete or contradictory
  `earlier_findings`.** Given a review run that was handed a record (spec 228
  AC-4) and ends `ok` with a result whose verdict is `approve` or
  `changes_requested`, when the driver checks the result (a fresh run and a
  kept run's result alike, spec 015 AC-10), after spec 228 AC-7's checks
  pass, then it returns `stage_failed` for the review with the reason
  `review: re-review <what>` naming the first problem, in this order: the
  record has earlier findings and the result has no `earlier_findings`
  (`result has no earlier_findings`); an entry's `finding` is greater than the
  number of earlier findings (`names earlier finding <n>, which the record does
  not hold`); two entries have the same `finding` (`names earlier finding <n>
  twice`); an earlier finding has no entry (`leaves out earlier finding <n>`);
  an entry has `settled: false` and no finding of `findings_on_pr` cites the
  criterion of earlier finding `n` (`has earlier finding <n> unsettled with no
  finding citing <criterion>`). As in spec 228 AC-7, the review's existing
  handling of a failed run then applies and no record is kept from the refused
  run. A result with verdict `escalate`, and a run handed no record, are not
  checked; a record with no earlier findings accepts an absent or empty
  `earlier_findings`.

- AC-5. **The scheduler classifies each finding of a re-review.** Given a
  review run on the normal pass that ends `ok` and was handed a record (the
  same test as spec 228 AC-4, against the claim's record before this run's
  result replaces it), when the driver takes the result, then it classifies
  each finding of `findings_on_pr`, independently and in this order:
  - `repeated` when the result's `earlier_findings` has an entry with
    `settled: false` whose earlier finding has the same `criterion` and the
    same `file`;
  - else `unclassified` when `file` is not a file at the current head (`git
    cat-file -e <current head>:<file>` fails), such as a finding on the pull
    request's description;
  - else `introduced` when `file` is among the paths the diff since touches
    (spec 228 AC-4) and `line` is within 3 lines of a line range that the diff
    since changes at the current head, read from the hunk headers of `git diff
    -U0 <reviewed head> <current head> -- <those paths>`: a hunk `+s,c` with
    `c` at least 1 covers lines `s` to `s+c-1`, and a hunk with `c` 0 (a pure
    deletion) covers lines `s` and `s+1`;
  - else `late`.
  The window of 3 lines *(agent's call)* lets a finding cited at the head of a
  changed block, or just beside it, count as introduced; a wider window would
  count as introduced defects that sat near the fix but were there before.
  The earlier findings are classified from `earlier_findings`: `settled` and
  `unsettled` are the numbers of entries with `settled` true and false. The
  classification is a pure function of the result, the record and the hunk
  ranges, for example `classifyFindings` in
  `tools/scheduler/src/chain/review-record.ts`, beside the git calls that feed
  it. When a git call it needs fails, every count of AC-6 is null and the
  run's result is taken as it would be without the counts; the classification
  never refuses a result.

- AC-6. **The counts are on the `review.result` event.** Given any review run
  whose `review.result` event the driver records, when it is recorded, then
  its payload carries, beside the fields recorded today, `re_review` (true
  when the run was handed a record, false otherwise) and the integers
  `findings_repeated`, `findings_introduced`, `findings_late`,
  `findings_unclassified`, `earlier_settled` and `earlier_unsettled`. When
  `re_review` is false, or a git call of AC-5 failed, all six are null; when
  the result has no `earlier_findings`, `earlier_settled` and
  `earlier_unsettled` are null and every finding that AC-5 would call
  `repeated` takes the next class that applies. The four `findings_*` counts
  sum to `findings`. `schemas/scheduler/event.json`'s `review.result` payload
  lists the seven fields as optional (`re_review` a boolean, the six counts an
  integer of at least 0 or null), so events recorded before this spec still
  validate.

- AC-7. **The reflection's issue timelines carry the counts.** Given the
  reflection input's issue timelines (`timeline` in
  `tools/scheduler/src/reflection/input.ts`), when a timeline is built, then
  each entry of its `reviews` carries, beside `at`, `verdict`, `findings` and
  `security`, the fields `re_review`, `repeated`, `introduced`, `late`,
  `unclassified` and `earlier_unsettled`, taken from the event's payload
  (`findings_repeated` and so on), each null when the payload lacks it. If
  `schemas/scheduler/reflection-input.json` lists the fields of a review
  entry, it gains these, nullable.

## 4. Interfaces and files

- `agents/stages/review.md`: the one-pass paragraph (AC-1), the
  `earlier_findings` paragraph, the fields sentence and the result line
  (AC-2). The rest of the prompt, including spec 228's re-review paragraph, is
  unchanged.
- `schemas/scheduler/review-result.json`: the optional `earlier_findings`
  array (AC-3).
- `schemas/scheduler/event.json`: the `review.result` payload's seven optional
  fields (AC-6).
- `schemas/scheduler/reflection-input.json`: the review entry's fields, if
  the schema lists them (AC-7).
- `tools/scheduler/src/types.ts`: `earlier_findings` on the review result's
  type (AC-3).
- `tools/scheduler/src/chain/review-record.ts`: the check of AC-4 (beside or
  inside `checkReReview`), the hunk ranges and the classification of AC-5.
- `tools/scheduler/src/chain/driver.ts`: calling the AC-4 check where
  `keepReviewRecord` calls `checkReReview`, and computing the counts for the
  `review.result` payload (AC-5, AC-6) from the claim's record before
  `keepReviewRecord` replaces it.
- `tools/scheduler/src/chain/`: any further pure helper the above needs.
- `tools/scheduler/src/reflection/input.ts`: the timeline's review entries
  (AC-7).
- `tools/scheduler/test/`: the tests of section 5, in new files or beside the
  existing review-record, schema, stage, driver and reflection tests, with any
  fixtures and helpers they need.
- `specs/026-event-store/spec.md` and
  `specs/228-re-review-reuses-first-review-record/spec.md`: the marks named
  in the status line (this spec's PR).
- `docs/delivery-system-design.md`: this spec's bullet in `## Children` (this
  spec's PR).
- Unchanged: `agents/profiles/` (every profile's review criteria and the
  security profile), `agents/sensitive-paths.txt`,
  `tools/scheduler/src/chain/machine.ts`, the runner and adapters, and every
  other stage prompt.

## 5. Verification

- A prompt test renders `agents/stages/review.md` and finds the one-pass
  paragraph (AC-1), the `earlier_findings` paragraph with its entry shape and
  rule for `settled: false`, the fields sentence naming `earlier_findings` as
  the seventh field, and the result line showing it (AC-2).
- A schema test validates review results with and without
  `earlier_findings` and fails each shape AC-3 names; every review-result
  fixture valid today still validates.
- Unit tests of the AC-4 check: each refusal reason in its order, an accepted
  complete `earlier_findings`, a record with no earlier findings and an absent
  field, and an `escalate` result left unchecked.
- Unit tests of the classification on a small git repository built in the
  test: a finding on a changed line is `introduced`, one 3 lines from a hunk
  is `introduced` and one 4 lines away `late`, a finding beside a pure
  deletion is `introduced`, a finding on an unchanged file is `late`, a
  finding on a file absent at the current head is `unclassified`, a finding
  matching an unsettled earlier finding by criterion and file is `repeated`,
  and the four counts sum to the number of findings (AC-5).
- Driver tests on the existing fake-harness world: a first review's
  `review.result` has `re_review: false` and null counts; after a fix that
  pushes a new head, the re-review's event has `re_review: true` and the
  counts of its findings; a security-pass result has `re_review: false`
  (AC-6); a re-review whose `earlier_findings` leaves out an earlier finding
  ends in `stage_failed` with a `review: re-review` reason (AC-4).
- An event-schema test validates a `review.result` payload with and without
  the seven fields (AC-6), and a reflection input test finds the counts on a
  timeline's review entries, null for an event without them (AC-7).
- The existing review, re-review, security-pass, event and reflection tests
  pass unchanged.
- `pnpm test` from the repo root.

## 6. Open decisions

None.
