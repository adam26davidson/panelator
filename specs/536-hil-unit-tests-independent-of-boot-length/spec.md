# 536. The HIL unit tests do not depend on how many frame lines the fake boot prints

Status: written 2026-12-27 from the delivery-system design for issue #1616
(findings 2728 and 2717); specs derived from that design need no maintainer
approval (design section 11). It marks two units:
[384-builtin-image-widget](../384-builtin-image-widget/spec.md) AC-10 (built;
amended: the settled-link test's `D` no longer follows the fake boot's frame
lines, AC-3 here) and
[375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md)
AC-10 (not yet built, issue #907 open; amended, applying once 536 is built:
its build moves neither the settled-link test's `D` nor the sampling test's
window, AC-3 here, with AC-1, AC-5 and AC-6). This spec's own build makes
the tests independent of the frame count; once it is built, the build of
375 changes neither test for its added scenes.
Class: tooling
Domain: automation
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 (a tooling spec hangs directly off a top design) and section 4
(agents resolve their own blockers; a flaw a filer records is fixed through
an ordinary spec); [spec 276](../276-hil-degraded-link-is-the-rigs/spec.md) AC-2 and
AC-5 (the link's samples, the settled wait before `relay-reconnect`'s
SIGTERM), whose rules this spec leaves as they are.

## 1. Goal

The fake serial session of the HIL unit tests (`FakeSerial` in
`tools/hil/test/fakes.ts`) advances the fake clock by 50 ms for every line it
gives. The fake boot (`bootLines`, through `runtimeLines`) prints one
`panelator frame ` line for each golden frame of the scenes in
`expected.runtime.scenes` of `tools/hil/board.json`. So every spec that adds
a conformance scene makes the fake boot longer in fake time, and tests whose
script is tied to the boot's length fail in files that spec does not mean to
change. Spec 384 moved one constant by hand; the build of spec 375 (#907)
lost a fix run and a scope-gate failure to another.

**What was measured.** The spec stage ran `tools/hil/test/` on `main`
(1066 tests, all pass) with the boot lengthened:

- with the six `conf-*` scenes, which have golden frames on `main`, added to
  `expected.runtime.scenes` (31 more frame lines): five failures, three of
  them timing (network.test.ts "waits for a settled link before the
  SIGTERM", `expected 23250 to be greater than or equal to 23500`;
  network.test.ts "sends the SIGTERM when the bound is reached, settled or
  not", `expected 13250 to be less than 12000`; run.test.ts "samples once a
  second from start, and carries the summary with the host and the rssi",
  rssi `null`) and two the deliberate pins of the scene list and the frame
  count in runtime-suite.test.ts;
- with 10, 22, 45, 62, 100 and 160 filler lines inserted before the
  conformance line: between two and four failures each, always among the
  three above and run.test.ts "samples nothing before relay-connect starts
  it, and nothing without a rig" (from 45 lines on). With 10 lines the rssi
  test already fails, so its margin today is under ten lines.

So four tests depend on the boot's length, two in each file, and no other
test under tools/hil/test/ does up to 160 extra lines. (At 300 extra lines,
15 s of fake time, the harness's own timeouts, such as `timeouts_s.runtime`,
fire in many tests: that is a boot that is too slow, not a script tied to a
length, and AC-1 keeps frame lines from ever producing it.)

**Why each fails.**

- The settled-link test fixes `D = 20_500` ms after the fake clock's start.
  The harness samples the link once a second from relay-connect's start,
  and `relay-reconnect` sends its SIGTERM once a window of
  `expected.link.settle_s` (3 s) holds retransmits of at most
  `retrans_share` (2 %) of what was sent. With retransmits at 10 % of the
  bytes sent until `D`, that comes between `D + 2400` and `D + 3400`
  depending on where the sample grid falls against `D`; the test's bound
  `D + 3000` holds for 40 % of the grid's phases. Every 50 ms of boot moves
  the grid.
- The bound test measures the SIGTERM from the fake clock's start, so its
  bounds (9 s to 12 s) move with the boot.
- The rssi of the result is that of the board's last `wifi state=up` line
  among the lines read (`linkOf` in `tools/hil/src/run.ts`). That line comes
  after the frame lines; the two run.test.ts tests read it only if it falls
  inside their fixed waits (3500 ms and 5000 ms).

**The fix.** Frame lines take no fake time in `FakeSerial` (AC-1), so the
scene list cannot move any test's timing. The four tests also stop resting
on the boot's length at all: the two network tests count from the link's
first sample (AC-3, AC-4), and the two run.test.ts tests read the board's
`wifi state=up` line before their wait (AC-5, AC-6). Each of the four runs
on the boot as it is and on a boot lengthened by filler lines (AC-2), which
keeps a new length dependence from coming back unseen. The harness sources
and `tools/hil/board.json` do not change.

## 2. Out of scope

- The harness itself: tools/hil/src/ (the settle rule, the sample interval,
  `linkOf`'s rssi, every timeout) and tools/hil/board.json are unchanged.
- The deliberate pins of `tools/hil/board.json` and the frame count in
  tools/hil/test/runtime-suite.test.ts ("is configuration" and
  `frameLines()` having 50 lines) and the fake's `conformanceLine` counts.
  A spec that changes the scene list changes board.json and names those
  pins as it does today; they assert the list, not a timing.
- Other non-frame lines of the fake boot: a spec that adds a status or boot
  line still makes the boot 50 ms longer per line. AC-2's lengthened runs
  hold that the four tests survive it; no other test was found to depend on
  it.
- The firmware's host test of the golden frames and every file outside
  tools/hil/test/.

## 3. Acceptance criteria

- AC-1. **Frame lines take no fake time.** Given a `FakeSerial` session,
  when its `nextLine` gives a line that starts with `panelator frame `
  (with the space, the text of `FRAME_PATTERN`; a `panelator frame-dump`
  line is not one), then the fake clock does not advance; for every other
  line it advances by 50 ms, and a `gap:` entry by its milliseconds, as
  today. A test in `tools/hil/test/fake-boot.test.ts` reads `bootLines(SHA)`
  to its end through a `FakeSerial` session, and again with its frame lines
  removed and with them given three times over, and asserts that the three
  reads end at the same fake time; and it asserts that a `panelator
  frame-dump` line still advances the clock by 50 ms.

- AC-2. **A lengthened boot.** `tools/hil/test/fakes.ts` exports
  `lengthened(lines: string[], n: number): string[]`, which returns the
  lines with `n` lines `panelator filler i=<i>` (`i` from 0) inserted right
  before the first line that starts with `panelator conformance `, and the
  lines unchanged for `n` 0. `tools/hil/test/fake-boot.test.ts` asserts
  that `lengthened(bootLines(SHA), 13)` has 13 more lines than
  `bootLines(SHA)`, that the 13 come right before the conformance line, and
  that reading it through a `FakeSerial` session ends 650 ms later than
  reading `bootLines(SHA)`.

- AC-3. **The settled-link test counts from the first sample.** In
  `tools/hil/test/network.test.ts`, "waits for a settled link before the
  SIGTERM" measures its probe's time and the SIGTERM's time from the fake
  clock at the probe's first call (the link's first sample, which
  relay-connect starts), not from the fake clock's start (`BASE`). Given
  retransmits at 10 % of the bytes sent until `D = 15_000` ms after that
  first sample and none after, the same `spaced` traffic and close script
  and `timeouts_s.link` of 40 s, when the suite runs, then
  `relay-reconnect` passes and its SIGTERM comes at or after `D + 3000` and
  before `D + 6000`, measured from the first sample. The test runs on
  `lengthened(boot(...), n)` for each `n` of 0, 13 and 100 (`it.each`), with
  the same bounds for each.

- AC-4. **The bound test counts from the first sample.** In the same file,
  "sends the SIGTERM when the bound is reached, settled or not" measures as
  AC-3 does, with retransmits at 10 % of the bytes sent throughout and
  `timeouts_s.link` of 4 s. Given its `spaced` traffic and a close after
  10 s of silence, when the suite runs, then `relay-reconnect` passes and the
  SIGTERM comes at or after 7000 ms and before 10 000 ms after the first
  sample (the traffic ends about 4 s after it, and the wait lasts the 4 s of
  the bound; the spec stage measured 8200 ms for every length). It runs for
  each `n` of 0, 13 and 100. The other tests of the describe block "a
  degraded link" keep their probes (`slow`, `clean`, `probeOf`) and what
  they assert.

- AC-5. **The sampling test reads the wifi line first.** In
  `tools/hil/test/run.test.ts`, the `sampling(wait)` test of the describe
  block "the link of a run, and outcome rig" first waits for a line that
  starts with `panelator wifi state=up `, for at most
  `timeouts_s.wifi` seconds of the board's config, then starts the link and
  waits `wait` ms as today. Given `rig([lengthened(bootLines(SHA), n)])` for
  each `n` of 0, 13 and 100, when "samples once a second from start, and
  carries the summary with the host and the rssi" runs, then it asserts
  what it asserts today: four probe calls 1000 ms apart, and the link
  summary `{ samples: 4, bytes_sent: <any number>, bytes_retrans: 0,
  rtt_ms_max: 7, host: "wifi", rssi: -51 }` with no schema error. "sums the
  rises of one connection and starts a new one when bytes_sent falls",
  which uses the same helper, asserts what it asserts today.

- AC-6. **The idle test reads the wifi line first.** In the same block,
  "samples nothing before relay-connect starts it, and nothing without a
  rig" has its `idle` test wait for the `panelator wifi state=up ` line as
  AC-5 does, then wait 5000 ms for nothing as today. For each `n` of 0, 13
  and 100 it asserts what it asserts today: no probe call, the link summary
  with `samples: 0`, `host: "unknown"` and `rssi: -51`, and no `link` in
  the result of a run without a rig.

- AC-7. **Nothing else changes.** The implementation changes only the four
  files of section 4. Every other test under tools/hil/test/ passes as it
  does on `main`, with its assertions unchanged.

## 4. Interfaces and files

tools/hil/ is a sensitive path; every file the implementation changes or
adds lies under it and is listed here.

- `tools/hil/test/fakes.ts`: `FakeSerial`'s session gives frame lines
  without advancing the clock (AC-1); the new export `lengthened` (AC-2).
- `tools/hil/test/fake-boot.test.ts` (new): the tests of AC-1 and AC-2.
- `tools/hil/test/network.test.ts`: the two `relay-reconnect` tests of AC-3
  and AC-4, measured from the first sample and run on lengthened boots.
  Their constants change (`D` from 20 500 after the clock's start to 15 000
  after the first sample; the bound test's bounds from 9000 and 12 000 to
  7000 and 10 000), which amends spec 384 AC-10's sentence on this test.
- `tools/hil/test/run.test.ts`: the `sampling` helper and the `idle` test
  wait for the wifi line, and the two tests of AC-5 and AC-6 run on
  lengthened boots.

The searches for the tests that pin the change: for `spec 384` and
`spec 375` in tools/hil/test/ (no hit); for the name fakes.ts and its
imports (every test file under tools/hil/test/, of which only the four
above hold an assertion this spec changes or adds, as the spec stage's run
of the whole directory with the change prototyped, 1066 tests passing for
0, 13 and 100 filler lines, showed); and for the literals `20_500`,
`9000`, `12_000`, `3500`, `5000` and `rssi: -51` (network.test.ts,
run.test.ts and cli.test.ts; cli.test.ts's `rssi: -51` reads a scripted
link of its own and needs no change).

## 5. Verification

- AC-1 and AC-2 are held by `tools/hil/test/fake-boot.test.ts`, AC-3 and
  AC-4 by `tools/hil/test/network.test.ts`, AC-5 and AC-6 by
  `tools/hil/test/run.test.ts`; `pnpm test` runs all three, and CI's
  required `test` check carries them. AC-7 is held by the rest of
  tools/hil/test/ passing in the same run.
- The review checks by reading: that the list of changed files it is handed
  holds the four files of section 4 and no other path under tools/hil/
  (none under tools/hil/src/, and not tools/hil/board.json) (AC-7); that
  the two network tests' probe and SIGTERM times count from the probe's
  first call and their bounds are those of AC-3 and AC-4; that the other
  tests of "a degraded link" still use `BASE` through `probeOf` unchanged;
  and that the run.test.ts assertions of AC-5 and AC-6 are those on `main`.
- The implement stage, once, before its last commit: it adds the six
  `conf-*` scenes to `expected.runtime.scenes` of `tools/hil/board.json`,
  runs `pnpm exec vitest run tools/hil/test/`, and reports in the pull
  request's description that the only failures are runtime-suite.test.ts's
  "is configuration" and "parses the lines, with trailing fields, and an
  older status line as before" (the deliberate pins of section 2); then it
  restores board.json. No criterion rests on that report: AC-1's test holds
  that frame lines take no fake time.

## 6. Open decisions

None.
