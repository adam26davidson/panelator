# 229. A failed check's name, and a block's cause, end and re-claim, are recorded as events the reflection reads

Status: written 2026-12-11 from the delivery-system design for issue #562;
specs derived from that design need no maintainer approval (design section 11).
Amends [026-event-store](../026-event-store/spec.md) AC-2,
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5 and
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-7, each marked in this spec's PR as section 4 records (spec 039). Specs
026, 028 and 060 are built; the marks are plain, and this spec's build
carries them out.
Class: tooling. Domain: backend *(agent's call, as in specs 125 and 220: the
work is in the scheduler's driver, service loop, GitHub client and
reflection input, all read by the plan stage's `backend` domain)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("What happens while it waits": an issue that waits on something
outside the chain releases its slot), section 4 (a PR is stopped only by
something its own work can answer) and section 6 (the event store, metrics
and reflection: the data needed to find bottlenecks is recorded);
[026-event-store](../026-event-store/spec.md) AC-2 (the events and their
payloads); [028-reflection-agents](../028-reflection-agents/spec.md) AC-5
(the reflection input and its per-issue timelines);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-1 to AC-8 (the failed check, the block, its record and its end);
[125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md) AC-2
and AC-3 (a fix verdict's paths block also ends by age);
[126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
AC-3 (how often main's checks are read for a `main_green` block);
[070-test-board](../070-test-board/spec.md) AC-5 and AC-6 (the `board`
block and its end); [220-yanked-crate-warns-in-pr-checks](../220-yanked-crate-warns-in-pr-checks/spec.md)
(the fix of the failure this spec's issue found).

## 1. Goal

Two things, as issue #562 asks.

**What failed on 2026-12-03 (part 1 of the issue).** Every one of the five
spec PRs whose verify started between 18:20 and 23:13 on 2026-12-03 (PRs
#549, #551, #553, #554 and #555, for issues #103, #427, #263, #264 and #265,
and also #548's PR #550) failed the required check `test` at its step
`sdk/rust/check.sh`, in `cargo deny check`:

```
error[yanked]: detected yanked crate (try `cargo update -p wasmi`)
error[yanked]: detected yanked crate (try `cargo update -p wasmi_core`)
advisories FAILED, bans ok, licenses ok, sources ok
```

`Cargo.lock` on `main` (b6abde7, the head since 2026-11-24) pinned `wasmi`
and `wasmi_core` 2.0.2, which crates.io had yanked after that head's checks
last ran, and `deny.toml` set `yanked = "deny"`. Main's recorded `test`
result was still the green run of 2026-11-24, so spec 060 AC-2's read of
main found nothing failed and the chain did not block on main directly.
Verify re-ran the failed job once (spec 060 AC-3; every failed workflow run
of the evening is `run_attempt` 2), which is why each verify took 24 to 53
minutes, twice the job's 12 to 25 minutes. The fix run then returned
`out_of_scope` naming `Cargo.lock` (and, for #264, also
`sdk/rust/test-host/Cargo.toml`), each fix result quoting the same yank, and
the chain blocked on those paths (`block.started` with `kind: "paths"` for
#103, #548, #427, #263 and #264). It stopped failing at 23:12:18, when PR
#552 (issue #132, spec 070) merged a `Cargo.lock` that moved both crates to
2.0.5; main's head 08bac549 changed `Cargo.lock`, so every paths block's
condition held from that tick. #265's PR #555 failed at 23:36 because its
run was the merge commit made at 23:06, before #552; its fix rebased and it
passed. Neither the scheduler tests under load (#545, #359) nor a red `main`
check run caused it: in each of the twelve failed jobs of those six PRs
(two attempts each) the only failed step is `Run sdk/rust/check.sh`, and
the `pnpm test` step passed.

The cause is the class that issue #884 found again on 2026-12-10 with
`serde` and that spec 220 has since fixed (#884 closed 2026-12-11): a yanked
crate is now a warning in `test`, and a daily check on `main` files it once
as a finding. This part therefore closes with that spec, and this spec adds
no rule to verify. The wider case (a spec-only PR failing a check its diff
cannot touch because `main` has not been re-tested since something outside
the repository changed) is reported as a finding of this spec's run for the
filer to rank, not built here.

**What the events cannot show today (part 2).** The 12-03 reflection could
not say any of the above from its input: the `chain.transition` from
`verify` to `fix` says only `event: "checks"`, `block.started` says only
`kind: "paths"`, and `block.ended` is recorded at the moment the blocked
issue is claimed again, which happens only when a slot is free (the loop
does not test a block's condition while the slots are full). So the four
blocks of 2.2 to 5.5 hours could not be split into time blocked and time
waiting for a slot. Reconstructed from the runs above, #103's block ended
the minute it was claimed (23:12 to 23:13), but #263's, #264's and #427's
ended at 23:12 too and they waited 0.9, 1.5 and 2.6 hours more for a slot.

After this spec, a transition on a failed check names the check and its
failed step; `block.started` says why the chain blocked, on which check,
and what ends the block; the loop tests every block's condition on every
tick and records `block.ended` when it first holds, whether or not a slot
is free, so the re-claim (`issue.claimed`) follows separately; and the
reflection input carries all of it per issue.

## 2. Out of scope

- Any change to what verify, fix, the block or the resume decide: which
  checks are required, the one re-run of spec 060 AC-3, the out-of-scope
  verdict, `MAX_BLOCKS`, the 24-hour age of spec 125, the order in which a
  free slot is given (spec 016). A block that has ended still waits for a
  free slot as today; this spec only records when.
- A rule for a spec- or design-track PR that fails a check its diff cannot
  touch while main's recorded result is stale. Reported as a finding (see
  section 1); spec 101 already makes such a failure cost no fix.
- The metrics of issue #498 (stage time, blocked hours per issue). This spec
  records the events they would read; it adds no metric definition.
- Other block kinds a later spec adds (the `issues` condition planned in
  `docs/designs/plan-waits-for-predecessor-issues.md`): that spec gives its
  own `reason` and `ends_when`, under AC-2's rule that every kind has them.
- Events recorded before this spec: they are not rewritten. Their
  `block.ended` falls at the re-claim, and AC-5 reports them as they are.
- The `#548` outage, the review cost (#520), rebase conflicts on the design's
  `## Children` (#421, spec 201): other issues.

## 3. Acceptance criteria

- AC-1. Amended by [405-failed-hil-result-is-judged-once](../405-failed-hil-result-is-judged-once/spec.md) AC-4: for a HIL failure `failed_step` is the names of the result's failed tests, and `null` only when the result names none or is invalid. **A transition on a failed check names it.** Given verify reads the
  PR's required checks and the result is `failed` (a required check run
  failed, or the board gate reports the HIL check failed), when the
  driver builds the `checks` event, then the event carries `failed: string[]`,
  the names of every failed required check in the order `gh.checks` returns
  them (`[<hil_check>]` for the HIL failure), and `step: string | null`, the
  name of the first step whose conclusion is `failure` in the job of the
  first failed check run, read with a new `gh.failedStep(jobId)` (`GET
  /repos/{owner}/{repo}/actions/jobs/{job_id}`); `null` when the check run is
  not an Actions job, has no failed step, is the HIL failure, or the read
  fails (a failed read is logged as `failed-step-unknown` and never fails
  verify). Every `chain.transition` recorded for a `checks` event whose
  status is `failed` carries `failed_checks` (the event's `failed`) and
  `failed_step` (its `step`) beside the payload of spec 026 AC-2; other
  transitions carry neither. For the 12-03 case the `verify` to `fix`
  payload reads `failed_checks: ["test"], failed_step: "Run
  sdk/rust/check.sh"`.

- AC-2. **`block.started` says why and what ends it.** Given the driver
  applies a `block` action, when it records `block.started`, then the
  payload is `{ kind, reason, check, main_sha, ends_when }` plus, by kind:
  - `main_green` (spec 060 AC-2): `reason: "main_red"`, `check` the
    condition's check, `ends_when: "required check <check> is neither failed
    nor pending on main's head"`;
  - `paths` with `source` `"fix"` or no `source` (spec 060 AC-6, spec 125
    AC-1): `reason: "paths"`, `check` the failed check's name from the
    state (`blocked.check`), `paths` and `source: "fix"`, `cause` the fix
    verdict's `cause` cut to its first 1000 characters, and `ends_when:
    "main changes a file equal to or under one of the paths, or 24 hours of
    scheduler running time pass"`;
  - `paths` with `source: "gate"` (spec 070 AC-3): `reason: "paths"`,
    `check` as the state holds it (may be `null`), `paths`, `source:
    "gate"`, `ends_when: "main changes a file equal to or under one of the
    paths"`;
  - `board` (spec 070 AC-5): `reason: "board"`, `check` `null`, `ends_when:
    "the test board's state is ok or unknown"`.

  `main_sha` is the condition's. The machine's `block` action carries the
  `cause` it already passes to the finding (spec 060 AC-4), so the driver
  has it. The `ends_when` texts are one function beside `#blockHolds`, so
  the sentence and the test of the condition sit together; a test asserts a
  text for every member of `BlockCondition`.

- AC-3. **The block's end is recorded when its condition first holds.**
  Given a `blocked/<issue>.json` record without `ended`, when a tick runs
  `#handleBlocked` after its fetch of `origin/main`, then the loop tests the
  record's condition (spec 060 AC-7 as amended by specs 070, 125 and 126,
  unchanged, including spec 126's pacing of the reads of main's checks)
  whether or not a slot is free. Given it holds, then the loop records
  `block.ended` with `{ kind, main_sha: <head>, by? }` (`by: "age"` for a
  spec 125 age end, as today), then writes the record back with `ended: {
  at, main_sha, by? }` (the event first: a crash between the two records a
  second `block.ended` on the next tick, which AC-5 ignores, rather than
  none), and logs `{ kind: "block-ended", issue, condition, main_sha, by? }`.
  Given it does not hold, nothing changes from today. A record with `ended`
  is not tested again: a block that has ended stays ended until the claim.
  `schemas/scheduler/blocked.json` and `BlockedRecord` gain the optional
  `ended` object.

- AC-4. **The re-claim follows when a slot is free.** Given a blocked record
  with `ended`, when a tick finds a free slot for it in the order of spec 016
  (after answered resumes and before standing agents, as today), then the
  loop writes the claim with `pendingEvent: { type: "unblocked", main_sha:
  <origin/main's head now>, by? }` (`by` from `ended`), removes the record,
  logs `{ kind: "unblocked", issue, condition, main_sha, ended_at, by? }`,
  records `issue.claimed`, and starts the chain, as spec 060 AC-7 does today;
  it records no second `block.ended`. Given no slot is free, then nothing is
  written and the record waits. The resume itself (spec 060 AC-8: rebase,
  push, verify) is unchanged; if main has gone red again between the end and
  the claim, verify finds it and spec 060 AC-2 applies, as it would for any
  later failure. The crash completions of spec 060 AC-7 and AC-9 stay: a
  claim with an `unblocked` pending event and a record still present removes
  the record; a record whose issue is closed is dropped, ended or not.

- AC-5. **The reflection input carries it per issue.** Given
  `reflection-input` is built (spec 028 AC-5), then:
  - an issue with a `block.started` event in the period also gets a
    timeline, beside those with a `merge`, an abandonment or a
    `pause.started`;
  - each entry of a timeline's `transitions` carries `failed_checks` and
    `failed_step` when its event has them;
  - each timeline gains `blocks`: one entry per `block.started`, in time
    order, `{ started_at, kind, reason, check, paths, source, cause,
    ends_when, ended_at, by, reclaimed_at, blocked_hours, slot_wait_hours }`,
    where `ended_at` is the first `block.ended` after `started_at` and before
    the issue's next `block.started`, `reclaimed_at` the first
    `issue.claimed` at or after `ended_at` and before that next
    `block.started`, `blocked_hours` is `ended_at - started_at` and
    `slot_wait_hours` is `reclaimed_at - ended_at`, in hours to two decimals;
    a field the events do not give is `null` (a block not yet ended, a
    `block.started` recorded before this spec with only `kind`).
  The delivery reflection's prompt (`agents/standing/delivery-reflection.md`)
  gains one sentence: a timeline's `transitions` name the failed check and
  step, and its `blocks` give each block's cause, its blocked hours and its
  slot wait, so a plan item about a block names them.
  A test over a recorded event set with a paths block that ends at 23:12:18
  and is re-claimed at 00:04:15 asserts `blocked_hours` and
  `slot_wait_hours` of that block and the `failed_checks` of the `verify` to
  `fix` transition before it.

- AC-6. **End to end.** A recorded world with two slots, both held by other
  chains, and a spec-track chain whose PR fails `test` (step `Run
  sdk/rust/check.sh`) on a cause outside its scope: the fix returns
  `out_of_scope` naming `Cargo.lock`, the chain blocks, main's head then
  moves with a change to `Cargo.lock` while both slots are still held, and
  one slot frees two ticks later. The test asserts, in order: the `verify` to
  `fix` transition with `failed_checks: ["test"]` and that `failed_step`;
  `block.started` with `reason: "paths"`, `paths: ["Cargo.lock"]`, the
  fix's `cause` and the `ends_when` of AC-2; `block.ended` on the tick main
  moved, while no claim is written; `issue.claimed` and the `unblocked`
  service-log record on the tick the slot frees, with no second
  `block.ended`; and the chain then verifies again as spec 060 AC-8 says.

## 4. Amendments to earlier specs

Each is a mark in this spec's PR (spec 039); the earlier text stays after
it.

- Spec 026 AC-2: `Amended by
  [229-block-cause-and-end-recorded](../229-block-cause-and-end-recorded/spec.md)
  AC-1 and AC-2: a chain.transition on a failed checks event carries
  failed_checks and failed_step, and block.started carries the block's
  reason, check and what ends it.`
- Spec 028 AC-5: `Amended by
  [229-block-cause-and-end-recorded](../229-block-cause-and-end-recorded/spec.md)
  AC-5: an issue with a block.started in the period also gets a timeline,
  whose transitions carry the failed checks and whose blocks give each
  block's cause, end and re-claim.`
- Spec 060 AC-7: `Amended by
  [229-block-cause-and-end-recorded](../229-block-cause-and-end-recorded/spec.md)
  AC-3 and AC-4: the condition is tested on every tick whether or not a slot
  is free, block.ended is recorded when it first holds, and the claim
  follows when a slot is free.`

Spec 060 AC-4 is not marked: its record fields stay, and AC-3 here adds the
optional `ended` to the record AC-7 writes. Spec 126 AC-3 is not marked: its
pacing applies as written, now also while the slots are full. Spec 125 AC-3
is not marked: its `by: "age"` is carried on the same events.

## 5. Interfaces and files

- `tools/scheduler/src/chain/types.ts`: `failed?: string[]` and `step?:
  string | null` on the `checks` event; `cause?: string` on the `block`
  action (AC-1, AC-2).
- `tools/scheduler/src/chain/machine.ts`: `block` puts `cause` on its
  `block` action (AC-2).
- `tools/scheduler/src/chain/driver.ts`: `verifyEvent` fills `failed` and
  `step` (AC-1); `recordTransition` takes the event and adds
  `failed_checks` and `failed_step` (AC-1); `blockIssue` records AC-2's
  payload.
- `tools/scheduler/src/github/client.ts` and
  `tools/scheduler/src/github/types.ts`: `failedStep(jobId)` (AC-1), and the
  fake clients the tests use.
- `tools/scheduler/src/service/loop.ts`: `#handleBlocked` tests the
  condition before the slot check and writes `ended` (AC-3), and claims an
  ended record when a slot is free (AC-4); the `ends_when` function beside
  `#blockHolds` (AC-2).
- `tools/scheduler/src/state/blocked.ts`: `ended` on `BlockedRecord` (AC-3).
- `tools/scheduler/src/reflection/input.ts`: `timeline` and the qualifying
  issues (AC-5).
- `schemas/scheduler/blocked.json`, `schemas/scheduler/event.json` and
  `schemas/scheduler/reflection-input.json`: the fields of AC-1 to AC-5,
  regenerated or edited as the schema tooling requires, where they restrict
  the fields.
- `agents/standing/delivery-reflection.md`: the sentence of AC-5.
- Tests under `tools/scheduler/test/`: the driver and client tests (AC-1),
  the chain and driver tests of the block (AC-2), the loop tests that hold
  spec 060 AC-7's cases (AC-3, AC-4, with full and free slots, an age end
  and a `main_green` end), the reflection input tests (AC-5), and an e2e test
  with its recorded world and fixtures (AC-6).
- `specs/026-event-store/spec.md`, `specs/028-reflection-agents/spec.md`
  and `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md`: the
  marks of section 4.
- `docs/delivery-system-design.md`: this spec under `## Children`.

Sensitive paths the implementation changes or adds: `tools/scheduler/`
(source, `tools/scheduler/test/` with its fixtures and helpers) and
`agents/standing/delivery-reflection.md` (one sentence of the prompt). The
change records more about decisions the scheduler already makes and moves
one event to the moment its condition is first seen; it does not change the
sensitive-path list, the security review criteria or instructions, what
routes a sensitive diff to the security review, that both reviews must
approve, or that a sensitive path must be listed in the spec. The new
GitHub read (`failedStep`) is a read of the repository's own Actions jobs
with the App's existing token. The fix's `cause` recorded on `block.started`
is model-written text already written to the issue's finding and history;
it is stored in the event store and read by the reflection as data.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the
  tests of section 5 added.
- AC-6's world fails on `main` before the change (no `failed_checks`, and
  `block.ended` only with the claim) and passes after it.
- Live check after deploy: on the next failed verify, `grep
  '"chain.transition"' <state>/events/<month>.jsonl | grep failed_checks`
  prints the transition, and the next `block.started` carries `reason` and
  `ends_when`. On the next block that ends while both slots are held, its
  `block.ended` precedes its `issue.claimed` by the time the slot took.

## 7. Open decisions

None.
