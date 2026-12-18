# Four-window quota replay (spec 289)

Replayed 2026-12-18, read-only, from the scheduler's state directory.
All times below are UTC. Dollars are reported run costs, not the provider's
own quota units. Rounded figures in tables are not inputs to comparisons.

## Sources and method

- `events/2026-12.jsonl`: `run.ended` payloads (including `started_at`,
  `ended_at`, stage, model, outcome and `cost_usd`), `quota.limit` and
  `quota.deferred`. Run ids are deduplicated. A malformed line at 87331
  on 2026-12-11 is skipped; it is not one of these four windows' run events.
- `log/service.jsonl`: the sample reset at
  `2026-12-14T05:58:55.825Z`, dropping five $91.860737 samples, and the
  four historical `quota-defer` lines on December 15.
- Prior successful runs in the October, November and December monthly
  event files supply the last-ten stage/model cost histories at each
  window's start, in completion order; subsequent accepted successful
  completions update those lists. November line 13167 has NUL bytes before
  a `slots.sample` and is also skipped. Neither malformed line supplies a
  cost observation. Missing histories contribute zero in flight and do
  not gate the candidate, as in production.

The replay is deliberately **window-local**, not a simulated re-execution
of chains. Keep the four observed provider-window boundaries and each
window's historical input histories. Use the capacity observations available
at that window's opening: none for the first two, $40.6076476 for the third,
and $40.6076476 plus $49.1316393 for the fourth. In the separately labelled
warm scenario supply a hypothetical valid $40.6076476 sample for the first
two windows too. Never describe that as a sample the live book possessed.
Do not infer samples in later windows from a counterfactual limit that did
not happen; the later windows are independent replay cases.

Within each window:

1. Merge Claude run start opportunities, completions, and the historical
   window-cause `quota.deferred` opportunities, in time order; completions
   precede starts on a tie. Use `started_at` for a run's opportunity, since
   the events do not record the earlier `planLaunch` instant. These are
   replay timestamps, not millisecond-accurate new service-log predictions.
2. At an opportunity use the minimum sample passing `sample >= 2 * estimate`
   and the maximum of each stage/model's last ten successful costs. Count
   other in-flight Claude runs, including Sonnet, excluding the own key.
   Fable and Opus candidates here are strong; Sonnet candidates here are
   standard and not planned. Existing cut-session resumes remain exempt;
   none of those early-window exemptions changes a listed deferral.
3. If the total strictly exceeds capacity, defer the issue or agent until
   reset. Suppress its later same-window runs and their costs and history
   updates: a chain cannot reach its implement stage after its review was
   deferred. Do not retry the same deferred key early, fill the freed slot,
   move work to an earlier time or invent a newly runnable stage's result.
4. Otherwise admit it, reserve its estimate while in flight, then add its
   recorded cost on completion and update successful history only. Record
   the sum of admitted recorded costs separately from any claim about what
   those runs would have cost to finish without a quota cut.

This method answers which **recorded opportunities** defer and how much
**recorded work** fits. It cannot predict a replacement queue or the future
cost of an interrupted run. Tests can pin the comparison at the first
opportunities with compact snapshots, without depending on live files.

## Actual measurements and cold replay

| Provider window | Observed spend | Samples available on opening | Changed first planned deferral | Admitted recorded spend in changed replay | Capacity minus spend at first deferral |
|---|---:|---|---|---:|---:|
| Dec 14 12:48–17:40 | $21.909023 | none | none | $21.909023 | not defined (no sample) |
| Dec 14 17:40–22:40 | $40.607648 | none | none | $40.607648 | not defined (no sample) |
| Dec 14 22:40–Dec 15 03:40 | $49.131639 | $40.607648 | 23:16:13.789, #543 review | $38.087252 | $14.246175 |
| Dec 15 03:40–08:40 | $47.442746 | $40.607648, $49.131639 | 04:08:21.528, #1141 review | $37.803053 | $7.010942 |

The full changed deferral list for the third window is:

| Opportunity on Dec 14 | Stage | Spent | In flight | Estimate | Capacity |
|---|---|---:|---:|---:|---:|
| 23:16:13.789 | #543 review | $26.361472 | $13.350972 | $3.714908 | $40.607648 |
| 23:19:43.795 | #446 review | $31.107016 | $7.429815 | $3.714908 | $40.607648 |
| 23:20:12.474 | #542 review | $34.582568 | $3.714908 | $3.714908 | $40.607648 |

For the fourth window:

| Opportunity on Dec 15 | Stage | Spent | In flight | Estimate | Capacity |
|---|---|---:|---:|---:|---:|
| 04:08:21.528 | #1141 review | $33.596706 | $13.458787 | $4.317786 | $40.607648 |
| 04:24:47.785 | #542 review | $34.192322 | $8.972525 | $4.317786 | $40.607648 |
| 04:40:04.622 | #544 review | $34.546296 | $4.486262 | $4.317786 | $40.607648 |
| 05:23:53.174 | #1176 spec | $37.803053 | $0 | $4.704995 | $40.607648 |

The historical #1141 deferral at 04:25:51 is not reached: its preceding
review was already deferred. The other three historical deferral
opportunities remain defer-worthy. The historical first deferral was #542
at 04:24:47.785, with spent $40.448026, in flight $3.1478048, estimate
$2.3999203 and capacity $44.8696425. Relative to the smaller sample it left
only $0.159622 of headroom while #1141's $3.383988 review was still running.

## Warm replay and the six runs

With the hypothetical $40.6076476 sample present from the start:

- The first window still has no planned deferral: $21.909023 of recorded
  work fits.
- In the second window the #540 plan defers at 20:21:22.184 (spent
  $35.9822252, in flight $2.2849332, estimate $2.8598758), and #541 spec
  defers at 20:22:41.719 (same spend and in flight, estimate $4.8180324).
  Both compare against $40.6076476. First-deferral headroom is $4.6254224.
  Admitted recorded spend is $38.6972984, below capacity by $1.9103492.
- The third and fourth cases are as above, with final admitted recorded
  spend below capacity by $2.5203960 and $2.8045944 respectively.

| Historically cut run | Recorded partial cost | Warm replay disposition | Actual cold replay disposition |
|---|---:|---|---|
| `446-fix-1-20261214T201847-rescue` | $2.715073 | admitted; recorded work fits after the two deferrals | admitted, no sample |
| `540-plan-1-20261214T202122` | $1.476500 | deferred at 20:21:22 | admitted, no sample |
| `541-spec-1-20261214T202241` | $0.433849 | deferred at 20:22:41 | admitted, supplies first sample |
| `446-review-1-20261214T231943` | $2.790832 | deferred at 23:19:43 | deferred at 23:19:43 |
| `542-plan-1-20261214T232303` | $1.272517 | not reached after #542 review defers | not reached after #542 review defers |
| `543-implement-1-20261214T232256` | $0.275814 | not reached after #543 review defers | not reached after #543 review defers |

The actual first limit is the #541 spec's at **20:22:49.787**, followed by
#446 fix at 20:23:10.103 and #540 plan at 20:23:27.103. The second group is
#446 review at **23:24:22.432**, #542 plan at 23:24:34.762 and #543 implement
at 23:24:36.459. Thus the design's six include the two initiating runs as
well as the four other affected runs. The weekly cut is separate.

Under the warm scenario, **none of the six encounters a capacity crossing
for its recorded work**: five do not launch, and the remaining rescue's
recorded cost fits. That is the supportable no-six result. It is not a
causal proof that the rescue would finish without a limit: its partial
$2.715073 already exceeds its $2.284933 reservation. Nor can that result be
asserted for the actual cold first limit. A maximum of past costs is not a
hard bound on future cost, and the provider's real quota is not dollars.
The post-deploy five-minute failure measure remains necessary.

## Why not leave estimates at their medians?

Using the same replay method with minimum capacity and one sample, but
median estimates:

- The third window first defers only at 23:20:12.474 (#542 review), at
  $34.582568 spent, with $6.479623 in flight and estimate $2.159874.
  #543 plan defers at 23:20:48 and #544 review at 23:22:01, but #446 review
  is already in flight. Admitted recorded spend is **$42.398445**, above
  the $40.607648 sample.
- The fourth window first defers #1141 review at 04:15:15.567, at
  $37.621231 spent (headroom $2.986417); admitted recorded spend is
  **$41.827579**, also above that sample.

Maximum estimates buy margin instead of merely replacing the old median
capacity with another optimistic plan. At the first deferral the maximum
rule reserves $14.246175 of the third window and $7.010942 of the fourth;
after admitted recorded work, only $2.520397 and $2.804594 remain. The first
number is the requested cost in window headroom; the second demonstrates
why it is not all quota left unused. No subsequent stage's unobserved work
is counted as a saving. Spec 260 AC-3 still lets a genuinely too-small
sample rise after one non-limited window above it.
