# 134. Spec 065's two-slot end-to-end test accepts either chain reserving first

Status: written 2026-12-06 from the delivery-system design for issue #276;
specs derived from that design need no maintainer approval (design section 11).
Class: debt. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain has no human stops, so a required check that fails for
a reason other than the change under test costs a fix stage and a rescue for
nothing) and section 10 ("Small work skips layers": a debt spec hangs
directly off a top design);
[065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md)
AC-2 (the next free number), AC-7 (the two-slot case this test drives) and
section 6 (the live check: "two `number-reserved` lines with consecutive
spec numbers");
[120-loop-tests-wait-on-scheduler-state](../120-loop-tests-wait-on-scheduler-state/spec.md)
(the same kind of fault, an assertion that loses under CI load, in the loop
tests). This spec marks no earlier text: spec 065 AC-7 says "the first spec
run's input has `spec_number: "065"`, the second's `"066"`", where first is
the first to reserve, and promises no order between two concurrent chains;
the test read it as "issue 7's run" and this spec brings the test in line
with the text as written.

## 1. Goal

The two-slot case of spec 065 AC-7 passes whichever of its two chains takes
the reservation lock first, so it no longer fails a required check when CI
is loaded.

### What is wrong today

The test "two spec-less issues claimed in one tick with two slots are given
065 and 066, each reserved in its claim, and both free their reservation" is
in `tools/scheduler/test/e2e-5.test.ts` (the issue names `e2e.test.ts`,
which was split into `e2e-1.test.ts` to `e2e-11.test.ts` by issue #360; the
case is unchanged). Checked on `main` at commit 3bb8d48:

- Both chains start in one tick as concurrent tasks. Each awaits the issue
  fetch and the sync of its own worktree (real git) before
  `reserveSerially` in `tools/scheduler/src/chain/numbers.ts` runs its
  reservation step, which reads every holder and writes one claim. The lock
  makes the two reservations distinct and consecutive; it does not decide
  which chain enters first.
- The scripted `answer` takes the spec path from a fixed map by branch
  (`spec-7` → `specs/065-x/spec.md`, `spec-8` → `specs/066-y/spec.md`), not
  from the number the run was given. If chain 8 reserves first it is given
  065 and its result names 066, so spec 065 AC-3's result check fails it,
  correctly.
- The assertions fix the order: `spec-7`'s input `"065"` and `spec-8`'s
  `"066"`; the `number-reserved` records equal to `[[7, "065"], [8,
  "066"]]`; each claim seen during its run carrying 65 for issue 7 and 66
  for issue 8; the two issue bodies ending with `065-x` and `066-y`.

So the test passes only when chain 7 wins the race, which it usually does.

### The fix

The scripted run writes its spec under the number its own input carries,
and the assertions check that the two runs were given 065 and 066 in some
order, and that everything each chain did matches its own number. The
scheduler is unchanged: the order of two concurrent reservations is not a
promise of spec 065, and adding one (for example, reserving in issue order
inside a tick) would serialise work for the sake of a test *(agent's
call)*.

## 2. Out of scope

- Any change under `tools/scheduler/src/`: the reservation, its lock and
  the result check stay as they are.
- Other tests of `e2e-5.test.ts` and the other end-to-end files: each runs
  one chain, or (spec 118's two-slot case in `e2e-11.test.ts`) already
  asserts counts rather than which issue ran.
- A case that forces chain 8 to reserve first: the worlds have no hook to
  hold one chain's issue fetch or worktree sync, and adding one to the
  shared helpers to pin an order the scheduler does not promise is more
  than the fault needs. Section 6 has the one-off trial that shows the
  reversed order passes.
- Spec 065's text: unchanged, and not marked (status line).

## 3. Acceptance criteria

All criteria are the implementation PR's, on the test named in section 1,
in `tools/scheduler/test/e2e-5.test.ts`.

- AC-1. **Each run writes the number it was given.** Given the scripted
  `answer` for the two spec runs, when it runs for a branch, then it reads
  `spec_number` from the run's own input (`input.json` beside
  `run.resultPath`, which the scripted adapter already reads into
  `RunSeen.input`) and writes, pushes and returns `spec_path`
  `specs/<spec_number>-<slug>/spec.md`, the slug being `x` for `spec-7` and
  `y` for `spec-8`; the PR number stays per branch (12 for `spec-7`, 13 for
  `spec-8`). Nothing in the answer depends on which run starts first.
- AC-2. **The two runs were given 065 and 066, in either order.** Given the
  tick has settled, then there are exactly two spec runs, one on `spec-7`
  and one on `spec-8`, and the set of their inputs' `spec_number` values is
  `{"065", "066"}`: sorted, they equal `["065", "066"]`.
- AC-3. **Each reservation record matches its own run.** Given the
  `number-reserved` records of the tick, then there are exactly two, one
  for issue 7 and one for issue 8, and each record's `spec` equals the
  `spec_number` of that issue's run. The records' order is not asserted.
- AC-4. **Each claim carried its own reservation during its run.** Given
  the claim files read by `answer` during each run, then the reservation
  that issue 7's run saw in claim 7 has `spec` equal to issue 7's
  `spec_number` read as a number, and likewise for issue 8 in claim 8.
- AC-5. **Each issue's `Spec:` line names its own number.** Given the tick
  has settled, then issue 7's body is `Do the thing.\n\nSpec:
  specs/<n7>-x/spec.md` and issue 8's is `Do the other thing.\n\nSpec:
  specs/<n8>-y/spec.md`, where `<n7>` and `<n8>` are the two runs'
  `spec_number` values. The test's last check, that a claim still on disk
  has `reserved.spec` null, stays as it is.
- AC-6. **Nothing else changes.** Given the implementation PR's diff, then
  it touches `tools/scheduler/test/e2e-5.test.ts` only, and within it only
  this test: no file under `tools/scheduler/src/`, `agents/`, `schemas/`,
  `docs/`, `specs/` or `.github/`, and no other test, is changed. The test
  keeps its name, its 120 s timeout and every fact it checks today except
  the order; no test is removed or skipped, and no gate, bound or label
  rule of specs 001 and 006 is touched (security criterion 5). When `pnpm
  test` runs from the repository root, then it passes, and `pnpm -F
  @panelator/scheduler typecheck` is clean.

## 4. Interfaces and files

The spec PR:

- `specs/134-two-slot-number-test-takes-either-order/spec.md` (this file).
- `docs/delivery-system-design.md`: this spec under `## Children`.

The implementation PR:

- `tools/scheduler/test/e2e-5.test.ts`: in the two-slot test, `answer`
  reads its run's `input.json` for `spec_number` (AC-1), and the assertions
  become those of AC-2 to AC-5. The `plan` map keeps the PR number and slug
  per branch and loses the fixed path.

No code, schema, prompt or agent definition changes, and no network
listener, outbound call or shell execution is added. `tools/scheduler/` and
`docs/delivery-system-design.md` are sensitive paths, so the security review
applies to both PRs (spec 006 AC-9). This spec plans no change to the
charter, to a protected maintainer decision, to the sensitive-path list, to
the security review's criteria or instructions, or to what decides that a
sensitive diff gets the security review, that both reviews must approve, or
that a sensitive path must be listed in the spec. The test is changed only
to drop an order the scheduler does not promise; every fact it checks stays
checked.

## 5. Verification

- Spec PR: `pnpm test` from the repository root passes (the spec-present
  gate and the design-tree check accept this spec and its `## Children`
  entry).
- Implementation PR: `pnpm install --frozen-lockfile` then `pnpm test` from
  the repository root pass, and `pnpm -F @panelator/scheduler typecheck` is
  clean (AC-6). `git diff main --stat` lists `e2e-5.test.ts` only.
- The reversed order passes: with a temporary delay of a second or more
  placed before issue 7's reservation (for example in the world's reply to
  `GET /repos/o/r/issues/7`, or at the start of chain 7's preparation),
  the test passes with issue 8 given 065 and issue 7 given 066; on `main`'s
  version of the test the same delay makes it fail. The PR says both were
  tried and the delay reverted.
- The assertions still bite: with the sorted-numbers assertion of AC-2
  changed to expect `["065", "067"]`, the test fails. The PR says this was
  tried and reverted.

## 6. Open decisions

None.
