# December 14–20 window decision replay (spec 363)

Extracted read-only on 2026-12-21 from the scheduler's local event files.
All times are UTC. The [normalized inputs](replay-input.md) contain 24
versions of observations referenced by 96 snapshots: 77 recorded window
wait decisions and the launch snapshots of all 19 recorded session cuts.

## Method and limits

Sources: events/2026-10.jsonl, events/2026-11.jsonl and
events/2026-12.jsonl for `run.ended`, `quota.limit` and `quota.deferred`;
log/service.jsonl for the reset and the December 20 decided-model and
reservation cross-check. No state was written, no run resumed, no provider
queried and no configuration changed.

1. Deduplicate `run.ended` by run id. Seed last-ten successful numeric costs
   in completion order from the earlier monthly records. Failed run costs
   contribute to window spend but never to the successful-cost history.
   Skip malformed JSON lines (October: zero; November: one; December: two
   at extraction). No malformed line supplies one of these snapshots.
2. Start evidence accumulation at the actual sample reset,
   2026-12-14T05:58:55.825Z. There are no session-limit or quota-deferred
   events between midnight December 14 and that reset. Reconstruct the
   existing book windows by Claude run start on completion, default five
   hours, with stated session resets changing the end. Use production's
   six-decimal accumulation (round half upward), and separate model-dollar
   totals. Round only displayed table numbers otherwise. Some reconstructed
   totals differ from the contemporaneous book by a few millionths of a
   dollar; never replace the normalized inputs with two-decimal figures.
3. Join run ids to `quota.limit`. Only key `claude`, scope `session`, is a
   hit. Keep successive versions of the same window's hit so earlier
   snapshots do not see its later spend. A positive unhit window becomes
   closed evidence only when the next observed window begins. Retain the
   most recent five windows of each kind. No December 16 Claude window is
   observed; weekly limits and non-Claude work are not fabricated windows.
4. Merge completions and query opportunities by timestamp, completions
   first on a tie. For a wait use its event time and reported `spent`.
   For a cut-run launch use `started_at` and reconstructed spend then.
   Attribute a requested-but-model-limited Fable wait to its decided Opus
   model; service-log entries cross-check that choice. Form the projected
   mix with maximum candidate and other Claude in-flight reservations,
   including standard tier, excluding the request's own issue/stage key.
   Infer in-flight presence from recorded start/end intervals and apply
   the existing window-start exclusion. This approximates the earlier
   launch decision; it does not recover its exact instant, unconfirmed
   reservations or the runner's preparation time.
5. At every query keep historical completions, costs and evidence fixed.
   Compare the old numeric rule (five samples, unhit close replaces only
   the lowest) with spec 363's typed, dated two-window corroboration rule.
   Both comparison replays use maximum estimates, even before spec 289
   deployed. Standard-tier candidates remain unplanned. The normalized
   fixtures supply the computed projected mix and retained observations
   to the shared production capacity selector.

This is an **independent-snapshot replay**, not a rescheduled execution of
chains. It does not suppress later historical work after an earlier
counterfactual wait, fill freed slots, invent a deferred run's completion
cost, or infer a new limit from incomplete recorded work. A comparison
excess is a plan trigger: spec 306's unchanged route may run a peer instead
of waiting. Historical wait snapshots had no usable route at that moment;
known-limit blocking still precedes planning in production. Cut launch
snapshots approximate planning opportunities, not a reconstruction of every
exemption or a promise that a launch would complete.

The 77 are **wait events**, including retries and standing agents, not 77
unique stages. Three are no longer excessive even under the old capacity
rule with the reconstructed maximum reservations; they used older estimates
or a different in-flight instant historically. Report the measured 77,
the controlled baseline's 74 and the new rule's 43 separately. Do not call
the difference 34 completed waits saved or convert it into `quota_hours`.

## Window results

These are book windows, not independently verified provider boundaries.
The last row is censored at 2026-12-21T00:00Z; its displayed scheduled end
is later and its spend is only completions observed before midnight.
`Cuts gated` means historically cut launch snapshots whose comparison is
excessive, with standard-tier exemption applied, old rule → new rule.

| Book window | Reconstructed spend | Actual cuts | Actual window waits | Old rule gates waits | New rule gates waits | Cuts gated |
|---|---:|---:|---:|---:|---:|---:|
| 12-14 05:59–10:59 | $21.664595 | 0 | 0 | 0 | 0 | 0 → 0 |
| 12-14 12:48–17:48 | $21.909023 | 0 | 0 | 0 | 0 | 0 → 0 |
| 12-14 17:49–22:40 | $40.607647 | 3 | 0 | 0 | 0 | 0 → 0 |
| 12-14 22:40–12-15 03:40 | $49.131638 | 3 | 0 | 0 | 0 | 2 → 2 |
| 12-15 03:40–08:40 | $47.442746 | 0 | 4 | 4 | 4 | 0 → 0 |
| 12-15 08:43–13:40 | $55.526453 | 2 | 0 | 0 | 0 | 0 → 1 |
| 12-15 13:42–18:40 | $33.423432 | 4 | 0 | 0 | 0 | 1 → 1 |
| 12-15 18:40–23:40 | $38.048050 | 0 | 0 | 0 | 0 | 0 → 0 |
| 12-17 10:40–15:40 | $47.429325 | 1 | 3 | 3 | 3 | 0 → 0 |
| 12-17 15:40–20:40 | $35.158990 | 4 | 0 | 0 | 0 | 2 → 3 |
| 12-17 20:40–12-18 01:40 | $48.836015 | 0 | 4 | 4 | 4 | 0 → 0 |
| 12-18 01:45–06:40 | $45.440522 | 2 | 0 | 0 | 0 | 2 → 2 |
| 12-18 06:43–11:43 | $37.103784 | 0 | 4 | 4 | 4 | 0 → 0 |
| 12-18 11:47–16:47 | $39.343568 | 0 | 5 | 5 | 0 | 0 → 0 |
| 12-18 17:23–22:23 | $37.227979 | 0 | 4 | 3 | 0 | 0 → 0 |
| 12-18 22:26–12-19 03:26 | $39.044982 | 0 | 5 | 4 | 0 | 0 → 0 |
| 12-19 03:31–08:31 | $38.207520 | 0 | 5 | 5 | 0 | 0 → 0 |
| 12-19 08:35–13:35 | $40.730523 | 0 | 4 | 3 | 3 | 0 → 0 |
| 12-19 13:38–18:38 | $45.269424 | 0 | 5 | 5 | 5 | 0 → 0 |
| 12-19 18:40–23:40 | $53.233863 | 0 | 1 | 1 | 1 | 0 → 0 |
| 12-19 23:41–12-20 04:41 | $44.751985 | 0 | 5 | 5 | 5 | 0 → 0 |
| 12-20 04:43–09:43 | $51.519220 | 0 | 7 | 7 | 7 | 0 → 0 |
| 12-20 09:44–14:44 | $58.320924 | 0 | 8 | 8 | 7 | 0 → 0 |
| 12-20 14:44–19:44 | $47.026960 | 0 | 13 | 13 | 0 | 0 → 0 |
| 12-20 19:44–12-21 00:44 (partial) | $47.636772 | 0 | 0 | 0 | 0 | 0 → 0 |
| **Total** | | **19** | **77** | **74** | **43** | **7 → 9** |

## The safety experiment: one higher close is not enough

At the last two session-cut review launches the old minimum is $38.048050.
The December 17 20:40 window subsequently closes at $48.836015 without a
session hit. Its mix is compatible with those December 18 launch snapshots.
If one close raises every older hit, their planning capacity becomes
$48.836015, which admits both:

| Launch | Spent | In flight, maximum | Candidate, maximum | Projected total | Two-window guard |
|---|---:|---:|---:|---:|---:|
| 12-18 04:43:49.874, #1191 review | $42.875888 | $0.2085143 | $2.1507112 | $45.2351135 | $33.423432 |
| 12-18 04:45:14.547, #1220 review | $43.937234 | $2.1507112 | $2.1507112 | $48.2386564 | $33.423432 |

Both were actually cut at 04:45:38Z. With only one later higher compatible
close after the relevant newer hits, the two-window rule does not raise
those guards; both comparisons remain excessive. No later successful
window is used to retroactively justify these launches. Requiring two
corroborating windows is therefore a safety choice grounded in the same
week, not a relaxation of the no-cut aim.

Of the 19 historically cut launch snapshots, nine are now gated, including
all seven gated by the prior-capacity maximum-estimate comparison. The ten
not gated are three cold-start Fable runs on December 14, six standard-tier
Sonnet runs, and #1141's Fable fix rescue launched December 15 at 14:52.
Its estimated total fits the guard and other running work subsequently
meets the limit. These remain unprotected opportunities, not zero predicted
cuts. A record of a cut is also a partial cost, not the cost to finish.

Spec 289's separate learned/warm four-window replay remains useful: its
suppression of later same-chain work answers a different, window-local
question. Keep those comparisons with typed fixtures; do not silently
replace this snapshot replay with its warm scenario.

## December 20, 15:52:22.698Z: review of #862

The event records spent $39.528791, in flight $11.1335366, candidate
$2.7005438 and the old minimum $48.836015. Total: **$53.3628714**.
The in-flight reconstruction matches the recorded reservation exactly:

| Run in flight | Model | Maximum reserved | Eventual reported cost |
|---|---|---:|---:|
| #842 fix rescue/fallback | Opus | $2.2458996 | $1.144033 |
| #605 implement | Sonnet | $4.4438185 | $0.448431 |
| #848 implement | Sonnet | $4.4438185 | $2.2220064 |
| **Total** | | **$11.1335366** | **$3.8144704** |

This is over-reservation in hindsight, but only the reservation is known
at launch. Retain it. The new guard is **$55.526453**, so #862 fits even
without changing an estimate. Compatible later windows at $53.233863,
$51.519220 and $58.320924 raise the lower recent hit guards. The $55.526453
hit itself has only one later close above it, so it remains the minimum
effective guard; $58.320924 is not promoted into an unconditional ceiling.

All 13 wait snapshots in this book window cease to be plan-gated, including
the six first review waits and their later retries. This is not a proof
that all six could finish in the window if admitted together. The host
also slept for roughly 136 minutes during their wait interval; the existing
OpenAI limits determined nearer retry times. Do not count those minutes as
a quota-planner speedup or change that routing to make the replay better.

## Operational judgement still required

The snapshot results justify building the policy with the maximum
reservations intact. They do not establish the `quota_hours < 2` target or
a counterfactual zero-cut week. After deployment, compare actual cuts and
`quota_hours` for the same seven-day period, while separating sleep and
fallback limits. A worse cut count is evidence against the policy, not a
reason to hide cold windows, standard-tier cuts or failed-run partial costs.
