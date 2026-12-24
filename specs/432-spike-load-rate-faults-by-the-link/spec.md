# 432. `spike-load` says when the rig's link explains its rate faults: such a window fails with `cause: "link"`, so the run is outcome `rig` and is re-run instead of fixed

Status: written 2026-12-24 from the delivery-system design for issue #1225 (a
finding of the spec stage of issue #995); a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 191](../191-runtime-spike-measurement/spec.md) AC-8 (amended: a
window whose only failed conditions are the rises of `rx` and `tx`, in a
link-degraded span, fails with `cause: "link"`, and a window with such a
fault gains one line on the link; AC-1 and AC-2 here) and
[spec 276](../276-hil-degraded-link-is-the-rigs/spec.md) section 6 (amended:
a rate fault of `spike-load` is a third kind of failure that can be the
link's; AC-1 here). Specs 191 and 276 are built (issues #436 and #1141
closed), so the marks are plain and this spec's build carries them out.
Not a correction of a landed spec (spec 200): the cause on `spike-load` and
its line on the link are behaviour no landed criterion asks for.
Class: tooling. Domain: automation (sensitive path: `tools/hil/`, named in
section 4; process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware PRs wait on the board's
check) and section 4 (every blocker that is not the maintainer's is resolved
by agents); [spec 276](../276-hil-degraded-link-is-the-rigs/spec.md)
section 3 (the terms *sample*, *span* and *link-degraded*), AC-6, AC-7 and
AC-8 (the cause, the outcome `rig` and its re-run);
[spec 191](../191-runtime-spike-measurement/spec.md) AC-8 (the rule of
`spike-load`) and AC-16 (the maintainer kept the pass rule);
[spec 356](../356-relay-reads-only-what-has-arrived/spec.md) (what skipped
the up frames).

## 1. Goal

`spike-load` judges a window of about two minutes with the relay rig's
traffic flowing. Its first condition asks that `rx` and `tx` rose by at
least 90% of what the rig's rates give (spec 191 AC-8, condition 1). The
test never looks at the link. So when the rig's network carries too little,
the window fails as a firmware fault, the run is outcome `fail`, and the
PR's fix stage is started for something it cannot fix. Spec 276 gave the
harness a reading of the link and the outcome `rig`, which the scheduler
re-runs, but it applied them to `relay-traffic` and `relay-reconnect` only.

**The run the issue names.** Check run 151279107647 (PR #1108, head
8489c2ab, 2026-12-13): `tx` rose by 485, at least 540.0, and `tx_skipped`
rose by 124 between the window's first and last quoted status lines. The
head before it (da0b70dd, check run 151255470280) passed with `tx` 569, and
the two heads differ only in a host test's build file. A second run of the
same evening failed the same way (`tx` rose by 423, at least 544.5,
`tx_skipped` by 183). Both ran before spec 276 recorded the link's figures,
so neither can show that its link was degraded.

**What the stored results show since.** The issue asks to choose between
judging these faults by the link and a lower least for `tx`. The scheduler's
stored `hil.result` events of December 2026 (to 2026-12-24T14:58Z) hold 215
results with a `spike-load` test: 204 passed, 7 were skipped and 4 failed
(the two above, and two of 2026-12-09 on conditions 4 and 5). Spec 356 was
built on 2026-12-20 (issue #875 closed 16:18Z): since then the relay task
reads only what has arrived, so a late segment costs no up frame.

| Passing results read | Count | `tx_skipped` rose in the window | Lowest rise of `tx` | Lost over 1% of 5 × (Δs − 1) |
| --- | --- | --- | --- | --- |
| before 2026-12-20T17:00Z | 115 | 52 | 573 | 7 |
| from 2026-12-20T17:00Z | 89 | 1 (by 4) | 604 | 0 |

The 89 later results all carry spec 276's `link`: 15 retransmitted over
0.6% of the bytes of their run, 1 over 2%, and 4 saw a round trip of 500 ms
or more. None of them lost an up frame against the least, and the lowest
rise of `rx` was 2402, with 2400 due. (The split is by the time the result
was read, so a head still on the older firmware would count as later. That
only makes the second row look worse than it is.)

So the two failures were the firmware fault that spec 356 fixed, set off by
the link. They are not a reason for a lower least: on the rig the up frames
now keep their grid, and a least that had let 485 of 600 pass would have
hidden that fault. What is left is the gap the issue's title names. A link
that is degraded badly enough still takes frames from the window: a send
that blocks skips up frames (spec 182 AC-7, which spec 356 leaves as it is),
and down frames that are late by more than the tolerance are not counted.
When that happens the failure is the rig's, and the harness has the reading
to say so.

After this spec, a window of `spike-load` whose only failed conditions are
the rises of `rx` and `tx`, over a span that spec 276's rule calls
link-degraded, fails with `cause: "link"`. Spec 276's rules then do the
rest without change: the run is outcome `rig`, never a pass, and the
scheduler re-runs it a bounded number of times before it counts as failed.

**The pass rule stays.** The maintainer kept the pass rule of `spike-load`
(spec 191 AC-16, maintainer answer, question #7557316957). This spec changes
nothing of it: every window that passes today passes, every window that
fails today fails, the leasts and `board.json`'s tolerances are as they are,
and the test still judges the first window and no other. Only what a failed
window says about its cause changes.

## 2. Out of scope

- **A different least, or a window passed over.** No rate, tolerance or
  window changes, and `spike-load` does not wait for a second window
  (section 6).
- **The other conditions.** A line that is not `net=up`, a changed
  `connects`, `fps`, `late`, `overruns`, `stopped`, a placement's calls,
  `resets` and a banner are never the link's, also when the link is
  degraded.
- **The link's rule and its values.** The terms of spec 276 section 3 and
  `expected.link` are used as they are; tools/hil/board.json does not
  change.
- **The outcome and the re-run.** Spec 276 AC-6 to AC-8 (with specs 361, 405
  and 424) hold as written. Nothing under tools/scheduler/ and no schema
  changes: the result's schema already admits `cause` on any test.
- **Firmware.** No file under firmware/ changes.
- **The rig's network** itself, which is the maintainer's (spec 276
  section 2).
- **The link's figures of a passing window.** A passing window's message is
  as today.

## 3. Acceptance criteria

Terms. *Sample*, *span* and *link-degraded* are those of spec 276 section 3,
with the limits of `expected.link`. The *window* is the one spec 191 AC-8
has `spike-load` judge. A *rate fault* of the window is one of the two
failures of its condition 1 that compare a rise with a least: `rx` rose by
less than its least, or `tx` rose by less than its least. The other two
parts of condition 1 (a line that is not `net=up`, a changed `connects`) are
not rate faults. The window's *span* is from the arrival of its first status
line to the arrival of its last status line, on the harness's clock.

- AC-1. **A rate fault in a link-degraded span is the link's.** Given the
  window is judged by the six conditions of spec 191 AC-8, as today, when
  every condition that failed is a rate fault and the window's span is
  link-degraded, then the test fails with `cause: "link"`. Given any other
  failed condition, alone or beside a rate fault, then the test fails as
  today, without a cause, whatever the link. Given a rate fault in a span
  that is not link-degraded (a run without a probe and a span with fewer
  than two samples included), then the test fails as today, without a
  cause. Given no condition failed, then the test passes as today, whatever
  the link. The test judges one window: none is passed over and no later
  one is taken. The leasts are unchanged. The outcome that the test records
  for the screen tests that start from it (spec 224 AC-19) is `fail` in
  each failing case, as today.
- AC-2. **The message names the link when a rate fault failed.** The
  message's first line, its numbers, the failed conditions and the quoted
  lines are as spec 191 AC-8 gives them; a message with `cause: "link"` also
  starts with the `spike-load mode=` line (it does not start with
  `link degraded:` as the messages of spec 276 AC-4 and AC-5 do, because
  the dev-logs and spec 191 AC-10 read that first line). Given the window
  has a rate fault, then one line follows the last failed condition and
  comes before the line `lines:`. It reads `link degraded: <figures>` when
  the span is link-degraded and `link not degraded: <figures>` when it is
  not, where `<figures>` is the text spec 276 AC-4 gives a span's figures
  (`link: <n> samples, bytes_sent rose by <n>, bytes_retrans by <n>, rtt_ms
  at most <n>`, with `none` for the round trip of a span without samples).
  The line is there for every window with a rate fault, with or without a
  cause, so that a failure can be set against the link's figures. Given the
  window has no rate fault, then the message holds no such line.
- AC-3. **The run is outcome `rig`.** Given a run whose `spike-load` failed
  with `cause: "link"` and whose every other failed test, if any, also
  carries that cause, then by spec 276 AC-6 and AC-7, unchanged: the
  result's test carries `cause: "link"`, its summary line starts
  `spike-load: fail [link] (`, the outcome is `rig`, and the tests that
  start from `spike-load` are skipped as today. A test of the run with the
  fake serial source, the fake relay rig and a fake probe shows it for a
  run in which `spike-load` is the only failed test.
- AC-4. **Tested where it is built.** The tests of `spike-load`, with the
  fake serial source, the fake relay rig and a fake probe on the fake
  clock, cover:
  1. a window short of `tx` alone, in a link-degraded span: `fail` with
     `cause: "link"`, a first line as spec 191 AC-8 gives it with
     `pass=false`, the failed condition `1: tx rose by`, and a line that
     starts `link degraded: link: `;
  2. the same for a window short of `rx` alone;
  3. a rate fault with a probe whose samples are not degraded: `fail`
     without a cause, and a line that starts `link not degraded: link: `;
  4. a rate fault in a run without a probe: `fail` without a cause, and the
     line `link not degraded: link: 0 samples, bytes_sent rose by 0,
     bytes_retrans by 0, rtt_ms at most none`;
  5. a rate fault beside another failed condition (the rise of `late`), in
     a link-degraded span: `fail` without a cause;
  6. a changed `connects` and nothing else, in a link-degraded span: `fail`
     without a cause, and no line that starts `link degraded:` or
     `link not degraded:`;
  7. a healthy window in a link-degraded span: `pass`, with no such line.

  The existing cases of spec 191 AC-8 (a pass, each of the six conditions,
  both skips, the window cut short) keep passing unchanged; the two that
  fail by `rx` and by `tx` run without a probe and also assert that the
  outcome has no cause.
- AC-5. **Documented.** `tools/README.md`, in its HIL part beside the two
  tests of spec 276, says that `spike-load` fails with `cause: "link"` when
  the only failed conditions of its window are the rises of `rx` and `tx`
  and the window's span is link-degraded; that it judges one window and
  passes none over; and that a window with such a fault carries the line
  `link degraded: ...` or `link not degraded: ...` with the span's figures.

## 4. Interfaces and files

Sensitive paths this spec's implementation changes, each matched by
agents/sensitive-paths.txt:

- `tools/hil/src/suite/spike-load.ts`: the rate faults, the span, the cause
  and the line (AC-1, AC-2). It uses the rule and the figures' text that
  tools/hil/src/link.ts already exports, and that file needs no change.
- `tools/hil/test/spike-load.test.ts`: the cases of AC-4; its `run` gains
  an optional probe, as the helper of the network tests has.
- `tools/hil/test/`: the test of AC-3, in the test file of the run or of the
  command line that suits it, and a fake or helper the new cases share.

Other files: `tools/README.md` (AC-5), and `dev-logs/` if the implementation
keeps a log.

Not changed: tools/hil/board.json, tools/hil/src/link.ts,
tools/hil/src/run.ts, tools/hil/src/check.ts, the suite's other tests,
schemas/scheduler/hil-result.json, everything under tools/scheduler/,
agents/ and firmware/, and the workflow file of the hil check.

The tests that pin what changes. The searches for `spec 191`, `spec 276`,
`spike-load`, `cause` and `link degraded` in the test files of the
repository find tools/hil/test/spike-load.test.ts as the one file whose
cases gain assertions (AC-4); no existing assertion becomes false, since
every existing case runs without a probe and a passing message is
unchanged. The cases of `relay-traffic` and `relay-reconnect` in
tools/hil/test/network.test.ts, and the tests of the result, the summary
and the outcome `rig`, assert nothing of `spike-load`'s cause and need no
change. No test asserts the text of tools/README.md that AC-5 adds to.

Interfaces: no new command, outbound call, listener, configuration value or
schema property. The probe, its sampling and `board.link` are those of spec
276 AC-1 and AC-2; sampling already runs until the suite ends, so it covers
the window.

## 5. Verification

- CI's required `test` check carries the tests of AC-3 and AC-4. The
  implement stage runs `pnpm test:affected` once its work is done and gives
  the output in the pull request's description.
- The diff changes tools/hil/, so the `hil` workflow runs on the pull
  request's head with the changed harness, and its check must pass. With a
  healthy link that run shows the pass path unchanged on the board:
  `spike-load` passes with the message of spec 191 AC-8 and no line on the
  link. The run cannot show the new cause, which needs a degraded link; the
  tests of AC-4 hold it.
- The review checks by reading: that
  `tools/hil/src/suite/spike-load.ts` computes the leasts and the six
  conditions as before and returns a cause only when every failed condition
  is a rate fault; that the list of changed files holds nothing under
  tools/scheduler/, schemas/, firmware/ or agents/ and not
  tools/hil/board.json; and that the marks on spec 191 AC-8 and spec 276
  section 6 (written by this spec's own pull request) are on `main`.

## 6. Design notes *(agent's calls)*

- **Why the link and not a lower least.** The table of section 1: since
  spec 356 the up frames keep their grid on the rig, with 15 of 89 runs
  retransmitting over 0.6% of their bytes, so the least of 90% is not tight
  for a healthy board. The two failures the issue rests on lost 19% and 30%
  of the up frames to a read that blocked, which was the firmware's fault
  and is fixed. A lower least would have passed that fault. It would also
  change the pass rule the maintainer kept (spec 191 AC-16).
- **Why the window fails with a cause, and is not passed over.**
  `relay-traffic` passes a degraded window over and judges the next, five
  seconds later. Here a second window costs two more minutes, and spec 191
  AC-8 has the test take the first window: which window is judged is part
  of the rule. A window the link spoiled is no measurement of "60 Hz with
  the relay's traffic running" either way, so it is not a pass. Failing
  with a cause keeps the rule and hands the run to spec 276's re-run, which
  is bounded (`bounds.rig_reruns`) and already built.
- **Why spec 276's rule over the whole window.** One rule for "the link was
  degraded" in the harness, with one set of values. The only figures there
  are support it at this length: before spec 356, the share of up frames
  that `spike-load` lost rose with the share of bytes its run retransmitted
  (spec 356's evidence.md: 0.4% lost at 0.3% to 0.6% retransmitted, 1.8% at
  0.6% to 2%, 6.1% over 2%), so a loss as large as the tolerance came with
  more than `retrans_share`. No failing window has been recorded with the
  link's figures yet. The line of AC-2 is there so that the next one is, and
  the values stay configuration (spec 276 section 6).
- **What it can excuse wrongly.** One sample with a round trip of 500 ms or
  more makes a span link-degraded, and a window holds about 120 samples, so
  a firmware fault that costs frames in a run with one slow round trip is
  given to the link (4 of the 89 later runs had such a sample somewhere in
  the run). The same holds for a firmware fault below the relay code (spec
  276 section 6). The cost is bounded: the run is never a pass, it is
  re-run, a fault of the firmware fails the re-run too, and past
  `bounds.rig_reruns` it counts as failed with its lines.
- **Only the two rises.** A lost connection, a restart or a missed frame
  rate under a bad link would be the firmware's to handle or a fault of its
  own, as spec 276 section 6 says of `relay-traffic`. A slow link gives the
  board less to do, so it explains no fault of conditions 2 to 6.

## 7. Open decisions

None.
