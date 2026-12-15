# Strong-tier spend per merged issue

Status: written 2026-12-15 for issue #1176 (plan #1175), when spec 277 was
split. The issue asks for a measurement of what each stage and model used of
each session window on 2026-12-14, and then for four separate cuts in
strong-tier spend, each in a different part of the scheduler. The measurement
is section 2; the four cuts are the four children. This design adds no product
decision and changes no stage's model or tier.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../delivery-system-design.md) section 8
("Token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions") and section 6.3 (an independent reviewer is a fresh session);
[ADR 0003](../decisions/0003-opus-fallback-on-model-limit.md) (the model a
strong-tier stage runs on is the maintainer's decision);
[spec 013](../../specs/013-quota-planning/spec.md) AC-8 and
[spec 260](../../specs/260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-1 to AC-4 (the window plan);
[spec 228](../../specs/228-re-review-reuses-first-review-record/spec.md)
(the re-review's record);
[spec 060](../../specs/060-out-of-scope-check-failure-blocks-on-main/spec.md)
(a check failure whose cause is outside the PR blocks instead of spending
fixes).

## 1. Intent

On 2026-12-14 every chain waited on the Claude usage limit for 12.4 of 24.8
hours. With the queue wait near zero and implement runs down to minutes, the
subscription's session window is what sets merges per day, and nearly all of a
window goes to the strong-tier stages. This design cuts what a merged issue
spends there, with every review, security review and check still run on every
pull request, and with every stage on the model and tier it has today.

It worked when, in a week with Fable available: `quota_hours` is below 0.3 h
per merged issue; `cost_per_merged_issue_usd` stays under 8; no `run.ended`
has outcome `failed` within 5 minutes of a `quota.limit` other than the run
that met the limit; the review and security review run counts per PR are
unchanged, and `post_merge_defects` and the review findings per PR do not
fall for lack of review. Section 3 says what the four cuts can and cannot do
for the issue's fifth measure (a window with four slots busy lasts 2 hours).

## 2. The measurement (2026-12-14 12:00Z to 2026-12-15 08:40Z)

Source: the `run.ended`, `quota.limit` and `quota.deferred` events of
`events/2026-12.jsonl`, the `review-record` lines of the service log, and the
results of the review runs, all in the scheduler's state directory. Costs are
the runs' reported `cost_usd`. A window is the provider's: it ends at the
reset its limit message stated.

**What each stage and model used of each window.** Claude runs only.

| Window (UTC) | How it ended | Claude spend | Fable review | Fable spec | Fable plan | Fable fix rescue | Other Fable | Sonnet (implement, fix, standing) | Opus |
|---|---|---|---|---|---|---|---|---|---|
| 12-14 12:48 to 17:40 | no session limit (the weekly limit of 08:24 had lifted; Fable ran from 14:16) | $21.91 | $8.55 (39.0%) | $1.32 (6.0%) | $1.40 (6.4%) | $1.45 (6.6%) | none | $5.50 (25.1%) | $3.69 (16.8%) |
| 12-14 17:40 to 22:40 | session limit at 20:23 | $40.61 | $20.88 (51.4%), 9 runs | $6.55 (16.1%), 4 runs | $3.77 (9.3%), 3 runs | $8.60 (21.2%), 4 runs | none | $0.80 (2.0%) | none |
| 12-14 22:40 to 12-15 03:40 | session limit at 23:24, 44 minutes after it opened | $49.13 | $23.72 (48.3%), 10 runs | $13.14 (26.7%), 5 runs | $7.97 (16.2%), 5 runs | $2.95 (6.0%), 2 runs | none | $1.36 (2.8%) | none |
| 12-15 03:40 to 08:40 | no limit; the window plan deferred four strong stages from 04:24, at $40.45 spent | $47.44 | $28.19 (59.4%), 10 runs | $4.70 (9.9%), 1 run | $5.72 (12.0%), 3 runs | none | $3.55 (7.5%), delivery reflection | $5.28 (11.1%) | none |

In the three windows with Fable on four slots, Fable took 89 to 98% of the
window and review alone 48 to 59%. All implement and fix work on Sonnet took
2 to 11%. Each of those windows was used up, or planned full, 44 minutes to
2 hours 34 minutes after its first run.

**Where a Fable run's cost comes from.** The reported cost of the 56 Fable
runs that ended `ok` fits exactly $16 per million tokens written to the cache,
$40 per million output tokens and $0.20 per million tokens read from the
cache (Opus: $8, $20 and $0.20). So a run's cost is what it reads into its
context for the first time and what it writes, not its number of turns:

| Stage on Fable (`ok` runs since 12-13 18:00Z) | Median cost | Cache write share | Output share | Cache read share | Median tokens written | Median output tokens |
|---|---|---|---|---|---|---|
| review (31 runs) | $2.39 | 58% | 35% | 7% | 91k | 19k |
| spec (10 runs) | $2.37 | 53% | 36% | 11% | 81k | 21k |
| plan (10 runs) | $1.35 | 64% | 30% | 7% | 64k | 9k |

The same stages on the Opus fallback: review $0.54 (43k written, 5k output,
97 runs), plan $0.40 (31k, 5k, 24 runs), spec $1.44 (82k, 23k, 21 runs). A
Fable review costs 4.4 times an Opus one: twice the price per token, twice
the context read and four times the output.

**Re-review (the issue's candidate 1).** Nine Fable re-reviews between
12-14 19:38Z and 12-15 04:20Z were handed the earlier review's record
(`review-record` with `handed: true`; issues #537, #531, #540, #541, #446
twice, #544, #1141 twice). They cost $27.18 together, 63 to 117% of the
review whose record they had (one, after a resumed first review, 182%). The
diff since the reviewed head was 674 to 13,702 characters. They carried
forward 6 of 101 criteria. The 22 Opus re-reviews of 12-13 19:29Z to 12-14
12:55Z carried 84 of 326.

The cause is in spec 228's own rule. AC-6 and AC-7 have a criterion judged
again whenever its evidence names a path the diff since touches. Seven of the
nine re-reviews were of a spec PR, where the fix edits the spec's `spec.md`,
and the record's evidence names that file for nearly every criterion (32 of
36 in the records of #541, #446 and #1141). So every criterion is judged
again, and to judge it the fresh session reads again what the first review
read: the re-review of #540 read the spec, `specs/README.md`, the parent
design, `docs/widget-abi.md`, the amended spec and fourteen other files, 140k tokens written against 117k for the first review. The record's
evidence already carries line ranges (`<path>:<from>-<to>`), which the rule
does not use.

**Plan runs for small fixes (candidate 2).** The plan runs of #538, #539,
#540, #541 and #544 cost $0.61 to $1.69 on Fable ahead of implement runs of
$0.14 to $0.48. The plan of #538 ($1.69) made 21 tool calls, reading two
specs, three source files and one test file and searching twelve times, to
return a task list of about 3,900 characters. 64% of a plan's cost is the
context it reads.

**Window planning (candidate 3).** The estimate did not let the cut runs
start: on 12-14 there was no plan at all. Spec 260 merged at 05:33Z on 12-14
and its AC-4 dropped the book's capacity samples once; spec 013 AC-8 plans
only with two samples; the next two samples were the limits of 20:23 and
23:24 themselves ($40.61 and $49.13). Those two limits cut six runs in flight
on the other slots for $8.97 (#446 fix rescue $2.72, #540 plan $1.48, #541
spec $0.43, #446 review $2.79, #542 plan $1.27, #543 implement $0.28); the
weekly limit at 08:27 cut #531's implement. From the third window the plan
ran, with the runs in flight counted (spec 260 AC-2): it deferred the reviews
of #542, #1141 and #544 and this issue's spec, and no run was cut.

What is left is the margin. The plan compares against the median of the
samples ($44.87 of $40.61 and $49.13) and counts each run, its own and those
in flight, at the median cost of its stage. A window that holds what the
lower sample held is therefore planned past its limit: in the 03:40 window
the plan let spend reach $47.44, and at $40.61 the limit would have cut the
$3.38 review of #1141 that was in flight when the first deferral was made.

**Rescues (candidate 4).** Issue #446's Fable fix rescues took $1.45 in the
first window, $8.60 in the second and $2.95 in the third, $13.00 in seven
runs, of which three ended `failed` ($6.75). The failures they worked on were
the `hil` check's `relay-traffic` and `relay-reconnect` tests, which issue
#1141 shows failing on heads whose diffs do not touch the relay path and on
main's scheduled run. Spec 060 blocks a chain instead of spending fixes when
main is red on the same check, but only on the spec and design tracks and
only for the checks whose state on main the scheduler keeps
(`required_checks`, today `test`); `hil` is neither.

## 3. What this design does not decide

**No tier or model changes.** The model each stage runs on is the
maintainer's decision (ADR 0003). The measurement does not show that only a
tier change would help, so this design does not ask for one. For the record:
in the three Fable windows ($137.18 of Claude spend), the four children can
remove at most about a third: the nine re-reviews cost $27.18, of which a
re-review at a third of its first review would have saved about $18; halving
the plan runs' $17.46 saves about $9; the rescues on the `hil` flake cost
$11.55; and the runs the limits cut cost $8.97, which the window plan already
saves. That is $47.50 of $137.18, which brings four busy slots from about $57 an hour to about $37.

**The 2-hour window.** A window holds $40 to $49. To last 2 hours with four
slots busy, spend must stay near $22 an hour, a cut of about 60%. The four
children do not reach it. The remainder is first reviews (about 33% of the
three windows) and spec runs (18%), which this design leaves as they are:
cutting them means less reading or less output per run, which is the stage
definitions' `effort: high` or the model, and neither is measured here. The
metrics the delivery reflection reads (`quota_hours`,
`cost_per_merged_issue_usd`) show whether the children were enough; if they
were not, the question of a tier is one for the maintainer, with the figures
of section 2 beside the ones measured then.

**The session window itself.** Its length, the provider's limits, the weekly
limit and the number of slots are as they are.

## 4. The four parts

Each part is one child. None waits on another: they change different files
and each is measured on its own figure.

1. **Re-review.** A re-review costs in proportion to the diff since the
   reviewed head, not to the pull request. Its judgement stays whole: every
   criterion has an entry, a criterion the diff can bear on is judged again,
   and the security pass never gets a record (spec 228 AC-8).
2. **Plan.** The plan run of an issue whose spec names few files costs in
   proportion to those files. The plan stays a fresh strong-tier session
   (spec 001 section 6), with its result, its gates and its right to refuse
   the spec unchanged.
3. **Window plan.** The plan keeps enough margin that a window which holds
   only what its lowest recent sample held still cuts no run in flight.
4. **Rescue.** No fix round and no rescue is spent on a check failure that
   the pull request's diff cannot have caused because the same check fails
   the same way on `main`.

## Children

- planned: re-review-judges-only-what-the-diff-touches
  title: A re-review carries forward every criterion whose evidence the diff since does not touch, by line range and not by file, and does not read the rest of the pull request again
  brief: Part 1 of section 4, with the figures of section 2 (nine Fable re-reviews, $27.18, 6 of 101 criteria carried, because spec 228 AC-6 and AC-7 have a criterion judged again whenever its evidence names a path the diff since touches, and a spec PR's fix touches the one `spec.md` that nearly every criterion's evidence names). The spec amends spec 228 AC-6 and AC-7 (and spec 234's additions to them) with marks: the test for judging a criterion again is narrowed from "its evidence names a path the diff since touches" to "a hunk of the diff since touches the lines its evidence names in that path, or the criterion is one the diff can bear on in the reviewer's judgement", using the line ranges the record's evidence already carries (`<path>:<from>-<to>`) and the hunks of the diff since that the driver already builds for `re_review` (`tools/scheduler/src/chain/review-record.ts`); evidence without a line range counts as the whole file, as today. The other reasons to judge again stay (a `not_met` criterion, one an earlier finding cites, `pr-description` or `ci` evidence). The driver's refusal of AC-7 follows the same narrowed test, so a carried entry is still refused when a hunk touches its evidence. `agents/stages/review.md` says, beside `{{re_review}}`, that a carried criterion's files are not read again, and the `re_review` input names per criterion whether the diff's hunks touch its evidence, so the reviewer need not work it out. The spec's stage first checks, on the records and results of the nine runs in the state directory, how many of the 101 criteria the narrowed test would have let carry, and states that number; it decides whether the record should also carry what the first review established about files outside the pull request (the parent design, other specs) so that a judged-again criterion does not read them again, and says why. It keeps: a fresh session for every review (delivery-system design section 6.3), every criterion with an entry at the current head, a full review whenever spec 228 AC-5 names one, the security pass without a record, and the review and security review run counts per PR. Verification includes a driver test with a spec-PR record whose fix touches one criterion's lines: the others carry and are accepted, and a carried entry whose lines a hunk touches is refused. The measure: a Fable re-review of a fix whose diff since is under 5,000 characters costs under 40% of the review whose record it has, read from `run.ended` and the `review-record` lines. It leaves the plan stage, the window plan and the rescue to its siblings.
  class: class:tooling
- planned: plan-of-a-small-spec-reads-only-its-files
  title: The plan run of a spec that names few files is handed those files' names and plans from them, so a small fix's plan costs a fraction of today's $1.3 to $1.7 on Fable
  brief: Part 2 of section 4, with the figures of section 2 (plan runs of $0.61 to $1.69 on Fable ahead of implement runs of $0.14 to $0.48; 64% of a plan's cost is the context it reads; the plan of #538 made 21 tool calls for a task list of 3,900 characters). The spec's stage first lists, from the events of the plan runs of #538, #539, #540, #541 and #544 in the state directory (`runs/<run id>/events.jsonl`), what each read and which of it the returned tasks used, and names the reading that the tasks did not need (to check for #538: its reads of `tools/scheduler/src/gates/scope.ts`, `tools/scheduler/src/spec/parse.ts` and spec 200, which concern how the scope gate reads section 4 and not the fix itself). From that it changes the plan stage's prompt (`agents/stages/plan.md`) and, where the reading is something the driver can hand over, the plan run's input (`schemas/scheduler/stage-input.json`, `tools/scheduler/src/stages/prompt.ts`): for example the paths the spec's interfaces and files section names, parsed as the scope gate parses them, and the spec's text itself, so the run opens the files to be changed and not the rules about them. It defines "small" by something the driver can read from the spec on `main` (such as the number of paths section 4 names), or shows that the change is right for every spec and needs no such test. It keeps: the plan as a fresh session on its own model and tier (spec 001 section 6, ADR 0003), the plan result's schema and every check the driver makes of it, the plan's `spec_gap` and `spec_first` results (and its `waiting` result once the planned child `plan-waiting-result` of `docs/designs/plan-waits-for-predecessor-issues.md` has added it; the spec pins `waiting` in no criterion or test before that) and its confirming or refusing of the correction track (spec 200), and the sensitive-path statement the plan makes for the scope gate. It removes no stage and merges none into another. The measure: the median `cost_usd` of Fable plan runs for issues whose implement run costs under $0.50 is under $0.70, with the share of those issues whose implement or fix stage later fails for a reason the plan should have caught no higher than before. It leaves the review, the window plan and the rescue to its siblings.
  class: class:tooling
- planned: window-plan-keeps-a-margin
  title: The window plan defers against the lowest capacity sample and plans from the first sample, so a window that holds what the smallest recent one held cuts no run in flight
  brief: Part 3 of section 4, with the figures of section 2 (no plan at all on 2026-12-14, because spec 260 AC-4 emptied the samples and spec 013 AC-8 needs two; then a plan against the median $44.87 of $40.61 and $49.13 that let the 03:40 window reach $47.44). The spec amends spec 013 AC-8 as spec 260 AC-1 to AC-4 amended it, with marks on spec 013 AC-8 and on spec 260 AC-2 (its "at least two remaining samples" and its comparison against `capacity`) and spec 260 AC-4 ("Until two new samples exist no stage is deferred", the two-sample rule unchanged), in `tools/scheduler/src/quota/book.ts` (`decide`): the capacity a stage is compared against is the lowest of the samples that pass the twice-the-estimate filter, not their median; one such sample is enough to plan; and the spec decides, with the reason, whether the stage's own estimate and those of the runs in flight stay the median of the last ten `ok` runs or become a higher figure of the same ten (the runs of one stage on Fable range from $0.83 to $4.32). Spec 260 AC-3's rule that a window closed without a limit replaces the lowest sample stays, so a capacity that was read too low rises again after one window. The spec replays the four windows of section 2 from the events and states what the changed rule would have deferred and when, and that it would have cut none of the six runs; it says what the rule costs in window left unused (the difference between the lowest sample and the spend at the first deferral). It keeps the parameters `quota.plan_windows` and `quota.session_window`, the deferral once per stage per window, standard-tier stages undeferred, and the `quota.deferred` event's fields. Tests are in `tools/scheduler/test/quota.test.ts` and `tools/scheduler/test/driver-1.test.ts` (the file that holds the `quota.deferred` and `plan_windows` deferral tests; there is no `tools/scheduler/test/driver.test.ts`). The measure: no `run.ended` with outcome `failed` within 5 minutes of a session-scope `quota.limit` other than the run that met it. The weekly limit, which states no window to plan, is out of scope. It leaves what the runs cost to its siblings.
  class: class:tooling
- planned: no-fix-or-rescue-for-a-check-failing-on-main
  title: A check that fails on the implementation PR as it fails on main starts no fix round and no rescue: the chain re-runs it once and then blocks as spec 060 blocks
  brief: Part 4 of section 4, with the figures of section 2 (seven Fable fix rescues of #446, $13.00, on `hil` failures in `relay-traffic` and `relay-reconnect` that issue #1141 shows on main and on heads that do not touch the relay path). The spec's stage first establishes from #446's claim history, the service log of 2026-12-14 12:00Z to 23:10Z and the `hil` runs of PR and main why neither spec 060's block nor spec 101's re-run applied (as read for this design: spec 060 AC-2 and AC-3 cover the spec and design tracks, and main's check state is kept only for `required_checks`, which holds `test` and not the firmware gate's `hil_check`), and corrects this brief's reading where the records differ. It then extends spec 060's rule, with marks on the criteria it amends (spec 060 AC-1 to AC-3 and the amendments of specs 101 and 126), to the implementation track and to every check the chain waits on for the pull request, the firmware gate's `hil` included: when such a check fails on the PR and the latest completed run of the same check on `main` failed, the chain spends no fix round and starts no rescue; it re-runs the failed jobs once (spec 101 AC-2) and, if the check fails again, blocks on `main` as spec 060 AC-2 blocks, with the cause sent to the findings filer once, and resumes as AC-7 resumes when main's check passes or main has moved. The spec decides, with the reason, what "the same way" needs beyond the same check failing on main (for `hil`, the failing test names that `tools/hil/` writes to the check's summary), and what happens for a check that flakes, failing on the PR while main's latest run passed: it states whether one re-run before the first fix (spec 101's rule, extended to this track) is enough, from how often #446's failing heads passed on a re-run. A rescue already in effect on the branch stays in effect across the block (maintainer direction of 2026-11-22, as spec 006 AC-1 is amended): the block returns the fix rounds and the rescue it spent, as spec 101 AC-5 does. Every check still runs on every PR and none is skipped or made optional: a PR merges only on a passing required check, as today. The files are `tools/scheduler/src/chain/machine.ts`, `tools/scheduler/src/chain/driver.ts`, the main-check read in `tools/scheduler/src/service/loop.ts` and their tests. The measure: no fix or rescue run starts for an implementation PR while the same check's latest run on main is failed, read from `run.ended` and the check runs. Making the `hil` tests themselves steady is issue #1141's, not this child's. It leaves what a review, a plan and a window cost to its siblings.
  class: class:tooling
