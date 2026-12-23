# 344. The OpenAI fallback takes long prompts and reports ChatGPT's usage limit, and a run that met a limit or never started costs the chain nothing

Status: written 2026-12-20 for issue #1408 (delivery plan #1407, kind
bottleneck). Amends
[001-scheduler-core](../001-scheduler-core/spec.md) AC-25 (what follows a
standard-tier run's limit, AC-4 here);
[013-quota-planning](../013-quota-planning/spec.md) section 2 and AC-2 (the
OpenAI limit message and its key, AC-2 and AC-3 here) and AC-5 (the wait of a
limited standard-tier stage, AC-4 here);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-4 (the
cause `HARNESS_START`, AC-6 here), AC-8 and AC-13 (the alarm and the ceiling
for a run that did not start, AC-7 here);
[092-chain-stage-waits-out-network-outage](../092-chain-stage-waits-out-network-outage/spec.md)
AC-4 (a run that did not start is not a failed stage, AC-6 here) and AC-5 (the
ceiling does not apply to it, AC-7 here); and
[190-model-limit-cutoff-relaunches-on-fallback](../190-model-limit-cutoff-relaunches-on-fallback/spec.md)
AC-5 (`retryDecision` for a standard-tier stage, AC-4 here). All five are
built (issues #24, #29, #35, #189 and #400 are closed, and spec 001 is the
scheduler itself), so the marks are plain. This is not a correction: it
changes what those criteria ask.
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain's bounds) and section 8 (token spend is bounded by the
maintainer's Anthropic and OpenAI subscriptions);
[ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md) (which
model a stage runs on; unchanged);
[013-quota-planning](../013-quota-planning/spec.md) (the quota book);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) (the bounds
count failures of the work, not of the infrastructure; the outage path);
[306-deferred-stage-runs-on-its-fallback](../306-deferred-stage-runs-on-its-fallback/spec.md)
(which sends more work to this fallback).

## 1. Goal

When Claude is limited or its window is full, a stage runs on OpenAI through
`pi`. Two defects make such a run die at once, and the chain counts each
death as a failure of the work. After this spec a prompt of any size reaches
`pi`, ChatGPT's usage limit is a limit in the quota book that covers every
model on that subscription, and a chain stage run that met a limit or never
started spends no attempt, rescue, re-plan or spec revision.

**What the records show** (the scheduler's run records and service log, read
2026-12-20).

- Six #1222 review runs of 2026-12-19 ended `spawn: spawn E2BIG`. The first
  one's prompt is 132,294 bytes, and the pi adapter passes the prompt as one
  argument; Linux refuses an argument of 128 KiB (131,072 bytes) or more.
- Since 2026-12-19T17:21Z, 20 runs ended with `The ChatGPT user has reached
  their Subscription Sharing usage limit. Ask the user to try again after
  their usage limit resets or use an API key instead.` Each has
  `apiErrorStatus` null, so nothing entered the book and the second attempt
  started seconds after the first. Both `openai/gpt-6.1-sol` and
  `openai/gpt-6.3-astra` met it.
- Three runs of 2026-12-15 met the same limit on fix and implement, which
  are standard tier. Recognising the message is not enough for those: on
  `main` a standard-tier stage whose fallback run is limited, or whose own
  run is limited above `retry_cost_limit_usd` or has no fallback, becomes a
  failed stage.
- #1222's last review was approved at 02:42:32Z on 2026-12-20. Its security
  review was moved to Sol by the window plan, met the limit twice, and the
  issue was abandoned at 02:42:41Z.

**The route for the prompt.** The installed `pi` (1.10.0) reads a piped
stdin to its end and uses it as the first message when no message argument
is given. The spec stage ran it in `--mode json` with a 200,000-byte prompt
on stdin, against an unreachable local model: the user message in its event
stream held the whole prompt. So the adapter uses stdin, as the Claude
adapter does. An `@file` argument would also pass the size limit, but pi
wraps a file's content as an attachment, and a prompt on stdin that starts
with `@` or `-` is not taken for a file or an option. pi trims white space
at the two ends of the input, which no prompt depends on.

## 2. Out of scope

- Any stage's model, tier, `fallback`, effort or bounds, the approved peers
  and `retry_cost_limit_usd`. No file under agents/stages/ changes, and
  every review and security review still runs.
- The launch decision and the window plan (specs 013, 289, 306). They read
  the new key through `blocking` and need no change. In particular a stage
  that a known Claude limit blocks, with OpenAI limited too, still waits for
  the Claude reset even when OpenAI may free up first.
- The backoff's numbers (15 minutes, doubling to 4 hours), and asking
  ChatGPT for the reset time.
- A run that timed out or was stopped at a bound, whatever it met before.
- A standing agent whose run never started: it keeps its retry, its finding
  and its notification. A standing agent's limited run is already postponed
  (spec 013 AC-7), and AC-2 makes that hold for ChatGPT's message.
- Bounds that earlier limited or unstarted runs spent: no ledger is
  rewritten.
- The stale state object of issue #1384, except for the hold AC-5 writes.

## 3. Acceptance criteria

In these criteria a run **met a limit** when `rateLimited` in
`tools/scheduler/src/runner/retry.ts` is true for its judgement (outcome
`failed`, `apiErrorStatus` 429), and **never started** when the runner could
not spawn its process, so that there was no child. The runner reports the
second as a field of the stage's outcome; it is never read from the text of
a reason.

- AC-1. **The prompt goes to pi on stdin.** Given any pi run (a first run, a
  resumed session, a conversation turn, a standing agent), when the command
  is built, then `Command.stdin` is the run's prompt exactly, no element of
  `argv` holds the prompt, and every other argument is as before. Given a
  prompt of more than 128 KiB and a stand-in `pi` executable found on the
  `PATH`, when the command is spawned through the runner's own spawn
  function, then the process starts, receives every byte, and there is no
  spawn error.

- AC-2. **ChatGPT's subscription limit is a limit.** Given a pi run whose
  last assistant message has an `errorMessage` that contains the words
  `subscription sharing` followed later by `usage limit` (case-insensitive,
  a space or an underscore between the words of each, so the error's code
  form also matches), when the adapter judges it, then `apiErrorStatus` is
  429, also when the message holds another bracketed number; the outcome and
  the reason are as before. Only `errorMessage` is read, never the model's
  own text: a run that ended `ok` and whose text quotes the message stays
  `ok` with `apiErrorStatus` null. Every other message is judged as before.
  *(agent's call: the two phrases rather than the whole sentence, so a
  reworded hint at its end does not bring the defect back)*

- AC-3. Amended by [381-openai-usage-read-through-codex](../381-openai-usage-read-through-codex/spec.md) AC-5 and AC-8: usable full-window Codex figures can record this limit without a run or give a failing run's limit a stated reset, and later figures can lift that reported limit without backoff. **The limit covers every model on the subscription.** Given such a
  run of `openai/gpt-6.3-astra` ends, then the book holds a limit with key
  `pi:openai` (the harness and the provider part of the model id), scope
  `unknown` and source `backoff`, with the reset of spec 013 AC-3: 15
  minutes after the first consecutive hit of that key, doubling, at most 4
  hours. One `quota.limit` event and one `quota-limit` line carry it. Then:
  - `keyCovers("pi:openai", "pi", m)` is true for every `m` that starts with
    `openai/`, and false for a model of another provider and for any model
    on the harness `claude`;
  - while it holds, the launch decision starts no run on Astra or Sol: a
    stage whose route would name either takes what is left of its route
    (Claude's fallback model under a Fable limit) or waits;
  - a run of any `openai/` model that ends `ok` clears the limit and its
    backoff count;
  - a 429 from pi with any other message keeps the key `pi:<model>`.

- AC-4. **A limit never fails a chain stage.** Given a chain stage run of
  any tier, a rescue, a security review and a question check included, that
  met a limit, and for which the retry rules start no further run in this
  step, then the step's event is a postponed `stage_failed` (`postpone:
  true`, `quota: true`). So `attempt`, the failure counts, the fix count and
  the conflict rounds, `rescues`, `specRescues`, `replans`, `specRevisions`,
  `chainFailures` and the history are unchanged, a rescue stays a rescue, no
  PR is closed and the issue is not abandoned, however often it repeats.
  What is new is the standard tier:
  - its own run met a limit and the stage names no fallback: postponed as a
    strong-tier stage is, until the reset of the limit that blocks its
    model, with spec 260 AC-5 applying;
  - its own run met a limit at a cost above `retry_cost_limit_usd` and the
    stage names a fallback: no second run starts in this step, and the claim
    is postponed to now, so that the next tick's launch decision moves the
    stage to its fallback or waits (as spec 190 AC-1 does for the strong
    tier, with its `quota-wait` line, and with the wait of issue #467 when
    the claim has `fallbackWrongKind`). When the book holds no limit that
    covers the model, because the book could not be written, the
    postponement is `waitAfterLimit`'s 15 minutes, so that no tick repeats
    the run at once;
  - its fallback run met a limit, whether the launch decision or the in-run
    retry chose it: postponed as a strong-tier stage is, until the reset of
    the limit that blocks its own model.

  At or below the cap the one in-run retry on the fallback stays. The strong
  tier keeps its rules, and through AC-2 they now apply to ChatGPT's
  message: for example, a review the window plan moved to Sol that meets the
  limit is postponed to now (spec 306 AC-5), and the next tick waits until
  the earlier of the window's end and the `pi:openai` reset (spec 306 AC-3).
  A run that ended `failed` for another reason, `timeout` or `bounds` is
  judged as before.

- AC-5. **A limited implement run keeps its commits.** Given an implement
  run with no PR bound that AC-4 postpones, whose step moved `HEAD` from
  where it started and left commits not on `origin/main`, then they are
  kept as spec 092 AC-3 keeps a transient run's: the `held` patch, the
  `held-work` line with `carried` the run's reason, and the `issue-<n>`
  entry of `heldWork`. The entry is in the claim on disk after the step,
  also when the worktree's preparation replaced the claim's state object
  (issue #1384). The next run starts from the held head, with no
  `recovered-commits` line. Without such commits `heldWork` is unchanged.

- AC-6. **A run that never started rejects the step and counts nothing.**
  Given a chain stage run that never started (any stage and tier, a rescue,
  a fallback run or a conversation turn), when the driver judges it, then it
  takes the path of spec 092 AC-1 under a cause of its own, `HARNESS_START`:
  - the driver's own rebase is undone, no fallback run follows, and no
    `stage_ok` or `stage_failed` is emitted, so everything AC-4 lists is
    unchanged, as are `resumeSession` and a conversation's `retried`;
  - a `stage-not-started` line with `issue`, `stage`, `attempt`, `run_id`
    and `reason` is logged beside the usual `stage` line;
  - the step is rejected with an error whose `code` is `HARNESS_START` and
    whose message is `run <run_id> did not start: <reason>`.
    `transientCause` returns that label for the code only, never from a
    message's text.

  The check comes after the host-refused and the transient checks, on a
  first run and on a fallback run. So a spawn error that names a transient
  cause, such as `ENOSPC`, keeps that cause, with its label and its alarm.
  Whatever the cause, the rejection's error carries a mark that its run never
  started, set from the outcome's field and not from any message, which AC-7
  reads. The loop then waits as spec 015 AC-5 says (60 s, doubling to 30
  minutes), and the same attempt runs again.

- AC-7. **Such an outage is reported, and never counted.** Given a claim
  whose runs keep failing to start, then:
  - the two-hour alarm of spec 015 AC-8 is raised once. With the cause
    `HARNESS_START` its finding reads `a harness that does not start blocks
    the chain`, its notification says for how long the chain's runs have not
    started, gives the last error and names no network, and its
    `infra_alarm` has kind `harness_start_outage`;
  - the 24-hour ceiling of spec 015 AC-13 does not apply to the failure of a
    run that never started, whatever its cause (`ENOSPC` and every other
    transient cause included): it adds nothing to `chainFailures`, the ledger
    or `outage.past_ceiling`, and leaves what `outage.past_ceiling` and
    `outage.ceiling` already record. So it never leads to a `chain_error`
    release or to abandonment, and the claim keeps retrying at spec 015
    AC-5's backoff. A failure of anything that did start, in the same outage,
    is judged by AC-13 as before.

  *(agent's call: the ceiling turns an endless deterministic failure into
  abandonment, which the issue rules out for a run that says nothing about
  the work. The price is a held slot until the cause is fixed; the finding
  and the notification are what get it fixed.)*

- AC-8. **The rules are written where they are read.** Given
  `tools/README.md` after the change, then its passage on the model a stage
  runs on under a quota limit also says that ChatGPT's usage limit blocks
  every `openai/` model at once (key `pi:openai`, retried with backoff
  because the message names no reset), and that a chain run which met a
  limit or never started is run again later and spends no attempt, rescue,
  re-plan or spec revision. Given `agents/standing/infra-health.md`, then
  one bullet says what an `infra_alarm` of kind `harness_start_outage` is:
  the outage alarm of one chain whose runs could not be started; the
  maintainer has been told and a finding is filed; one that continues is a
  finding, not an action.

## 4. Interfaces and files

The implementation may change only:

- `tools/scheduler/src/adapters/pi.ts`: the prompt on stdin (AC-1), the
  limit message (AC-2).
- `tools/scheduler/src/quota/parse.ts`: the recogniser the adapter and
  `parseLimit` share, the key `pi:<provider>`, and `keyCovers` (AC-2, AC-3).
- `tools/scheduler/src/runner/retry.ts`: `retryDecision` returns `postpone`
  or `relaunch` for a limited standard-tier run where it returned `none`,
  and `afterFallback` returns `postpone` for a limited run of any tier
  (AC-4). The standing runner shares both. No standing definition names a
  fallback, so its behaviour does not change.
- `tools/scheduler/src/runner/run.ts`: the outcome's field for a run that
  never started (AC-6).
- `tools/scheduler/src/chain/driver.ts`: the standard tier's postponements
  (AC-4), the hold (AC-5), the check for a run that never started and the
  mark on its rejection (AC-6).
- `tools/scheduler/src/chain/transient.ts`: the label `HARNESS_START`
  (AC-6).
- `tools/scheduler/src/service/loop.ts`: the alarm's texts and kind, and the
  exemption from the ceiling (AC-7).
- `agents/standing/infra-health.md` and `tools/README.md`: AC-8.

Tests whose assertions change or that gain some:

- `tools/scheduler/test/adapters-pi.test.ts`: the test of the command line
  asserts that the last argument holds the prompt, which AC-1 makes false;
  it gains AC-1's and AC-2's cases.
- `tools/scheduler/test/fixtures/streams/pi-subscription-limit.jsonl` (new,
  the exact message, cut from a recorded run and trimmed to the fields the
  adapter reads) and `tools/scheduler/test/fixtures/streams/README.md`,
  which describes each fixture.
- `tools/scheduler/test/run.test.ts`: the prompt over 128 KiB through the
  runner (AC-1); the spawn-failure test gains the new field (AC-6).
- `tools/scheduler/test/quota.test.ts`: AC-3.
- `tools/scheduler/test/retry.test.ts`: it asserts `none` for a limited
  standard-tier run above the cap, without a fallback, and after a fallback
  run; AC-4 makes the three false.
- `tools/scheduler/test/driver-1.test.ts`: AC-4 and AC-5.
- `tools/scheduler/test/driver-2.test.ts`: AC-6.
- `tools/scheduler/test/transient.test.ts`: the label (AC-6).
- `tools/scheduler/test/loop-3.test.ts`: AC-7.
- `tools/scheduler/test/infra-health-input.test.ts`: the bullet of AC-8,
  beside the test of the `harness_auth_outage` bullet.
- `tools/scheduler/test/e2e-7.test.ts`, with
  `tools/scheduler/test/helpers/e2e-routes.ts` for a scripted run that never
  starts and one that meets ChatGPT's limit: the chains of section 5.

The search covered the files named above, their importers, the numbers of
the five amended specs with the amended criteria, and the literals `E2BIG`,
`spawn:` and the alarm kinds, in every package's tests.
tools/scheduler/test/e2e-8.test.ts asserts a standing agent's `spawn E2BIG`
failure, which section 2 keeps, and no other hit holds an assertion this
spec makes false. The quota book's source, tools/scheduler/src/quota/book.ts,
needs no change. tools/scheduler/ and agents/ are sensitive paths; the files
under them are listed above one by one.

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them:

- The two tests the issue asks for: the pi adapter started with a prompt
  over 128 KiB (AC-1), and the exact limit message fed through the adapter
  and a driver step, giving a postponed stage, a `pi:openai` limit in the
  book and the same `attempt` (AC-2 to AC-4).
- Driver tests of AC-4 for a standard-tier run without a fallback, one above
  the cap, one above the cap whose limit is not in the book, and a limited
  fallback run by each of its two routes; for a rescue; and for an Astra
  stage under a Fable limit, whose next launch is on Opus and not on Sol.
- End-to-end chains: a security review that meets ChatGPT's limit twice in a
  row on a claim whose rescue, re-plan and spec revision are spent is
  neither abandoned nor its PR closed, and merges once a later run approves;
  an implement run that never starts twice and then succeeds shows `attempt`
  1, no rescue and one outage that ended.
- Loop tests of an outage of runs that never started, older than 24 hours,
  with the host probe passing, one with cause `HARNESS_START` and one with
  cause `ENOSPC`: however many failures past the ceiling, no chain failure,
  no release, one alarm; and the same claim with a network failure of a run
  that did start still counts past the ceiling.

The implement stage runs these test files while it works, then
`pnpm test:affected` once, and reports the mode it chose. The review judges
AC-8 and the absence of any change under agents/stages/ by reading.

After the merge, the delivery reflection reads from the event store and the
run records whether it worked: no run ends with E2BIG as its reason; no
chain is rescued or abandoned on a limit; every run that ended on ChatGPT's
message has a `quota.limit` event with key `pi:openai`; and
`review_rework_per_merge` (1.25 for 2026-12-14) falls.

## 6. Open decisions

None.
