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

## 3. What this design does not decide

**No tier or model changes.** The model each stage runs on is the
maintainer's decision (ADR 0003). The measurement does not show that only a
tier change would help, so this design does not ask for one. For the record:
in the three Fable windows ($137.18 of Claude spend), the four children can
remove at most about a third: the nine re-reviews cost $27.18, of which a
re-review at a third of its first review would have saved about $18; halving
the plan runs' $17.46 saves about $9; the fix rescues cost $11.55 (issue
#446's $9.27, which section 2 finds spent on no check failure main shared, and
issue #531's $2.28); and the runs the limits cut cost $8.97, which the window
plan already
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

- `specs/288-re-review-judges-only-what-the-diff-touches/spec.md` (issue #1191)
- `specs/305-plan-of-a-small-spec-reads-only-its-files/spec.md` (issue #1192)
- `specs/289-window-plan-keeps-a-margin/spec.md` (issue #1193)
- `specs/424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md` (issue #1194)
- `specs/562-strong-tier-design-states-446-rescues-as-recorded/spec.md` (issue #1731)
