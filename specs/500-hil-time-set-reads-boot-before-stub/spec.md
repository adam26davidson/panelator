# 500. HIL harness: `time-set` reads the boot after its write, with nothing stored, before it starts its stub

Status: written 2026-12-26 for issue #1554, a bug in the test equipment of
the v0 build design's `firmware-board-time` part; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[spec 247](../247-firmware-board-time/spec.md) AC-12 (the `time-set` item;
AC-1 and AC-2 here),
[spec 416](../416-tools-readme-hil-time-tests/spec.md) AC-3 (the `time-set`
item of `tools/README.md`; AC-5 here) and
[spec 484](../484-hil-network-write-stops-stubs/spec.md) AC-6 (the
`time-set` paragraph of `tools/README.md` no longer stays as it was; AC-5
here). Specs 247, 416 and 484 are built (issues #995, #1092 and #1406
closed), so the marks are plain and this spec's build carries out every
amendment.
Class: bug. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Firmware is tested on the board" and "In milestone 2 the rig's
relay peer is the stub");
[spec 247](../247-firmware-board-time/spec.md) AC-12 (the test
`time-set`);
[spec 484](../484-hil-network-write-stops-stubs/spec.md) AC-1 (the write
ends every stub before it touches the board).

## 1. Goal

`time-set` (`tools/hil/src/suite/time.ts`) checks that the boot after
`reset-button`'s wipe printed `tz source=boot state=none`, takes `mark`,
calls `board.writeNetwork()`, and as soon as that call resolves starts its
stub with `--push-screen` (the clock screen) and `--time` with
`expected.time`'s zone. It then waits, from `mark`, for
`screen source=push state=applied`.

In hil run 50533595775 (head 7d7af4fb) and in the failed run on head
f636e256 the lines read after `mark` held a boot whose
`tz source=boot state=loaded zone=Asia/Kolkata` and
`screen source=boot state=applied ... stored=1` already carried what
`time-set`'s stub sends, and the push was answered
`screen source=push state=unchanged`, `tz source=relay state=unchanged`.
`Asia/Kolkata` is the zone of `expected.time` in `tools/hil/board.json`,
which only `time-set`'s stub sends, and the write ends every stub before it
touches the board (spec 484 AC-1). So a boot of the board reached
`time-set`'s own stub, stored the screen and the zone, and was reset again
before the boot whose lines the harness read: the boot that stored them is
one the harness never read. `time-set` failed, and `time-rule` and
`time-cert-dates` were skipped.

What reset the board that further time is not established by reading the
harness. `writeNetwork` (`tools/hil/src/run.ts`) resolves when the new
serial reader has printed its attach line, which `reader.py` prints before
it pulses the board's reset (spec 494 AC-1), so the stub starts at about
the time of that reset, while the boots of the write are still under way.
Whatever the source, the cause of the failure is that `time-set` starts its
stub before it has read a boot of the board. After this spec it starts the
stub only once it has read the boot after its write, and that boot's lines
say no rule and no screen is stored. Every boot that can reach the stub is
then that boot or a later one, and the reader reads each of them, so the
board's `screen source=push state=applied` is read whichever boot prints
it. When the boot after the write already holds a rule or a screen, the
test fails before it starts the stub, with a message that says so, rather
than at the push 65 s later; and when the board boots again after the stub
started and the test fails, its message says that too, so a later failure
shows where a further reset fell.

## 2. Out of scope

- The firmware, the relay stub's program (backend/crates/relay-stub) and
  what the stub sends.
- `writeNetwork` in `tools/hil/src/run.ts`, the serial reader
  (`tools/hil/src/docker.ts`, `tools/hil/src/reader.py`) and the two resets
  of the write. The harness still does not read the boot between them
  (spec 484 section 2). Finding where the further reset of the issue comes
  from is left to the evidence AC-3 adds.
- Accepting `state=unchanged` for the push, or erasing the stored screen
  as part of the write: `time-set` still asks that the board store the
  screen and the rule the stub sends (spec 247 AC-12).
- `time-rule`, `time-cert-dates`, the other suite modules and the order,
  names and skips of the HIL tests.
- Issue #1406's writes (spec 484), which have their own spec.

## 3. Acceptance criteria

- AC-1. **The boot after the write is read before the stub starts.** Given
  `time-set` has read `tz source=boot state=none` after the wipe and taken
  `mark`, when `board.writeNetwork()` resolves, then before it starts any
  stub (before its `restart` is called) `time-set` reads, from `mark` on
  and within `timeouts_s.reset`, a boot banner (a line matching
  `panelator boot `), and from that banner on, within `timeouts_s.reset`,
  the boot's first `panelator tz source=boot` line and its first
  `panelator screen source=boot` line. A banner that does not come fails
  the test with a message that holds `no boot banner after the network
  write`; a tz or screen line that does not come fails it with a message
  that holds `no tz source=boot line in the boot after the network write`
  or `no screen source=boot line in the boot after the network write`. The
  options, the stub and every later check of `time-set` are as they are on
  `main`, except that the waits that read from `mark` (the push, the
  placement line and the time line with `first=1`) read from that banner
  on.

- AC-2. **That boot holds nothing time-set sends.** Given the lines AC-1
  read, when the tz line's state is not `none`, then `time-set` fails with
  a message that holds `the boot after the network write already holds a
  stored rule before time-set's stub started:` followed by the tz line;
  when the screen line's state is not `none`, it fails with a message that
  holds `the boot after the network write already holds a stored screen
  before time-set's stub started:` followed by the screen line. The tz line
  is judged first. In either case `time-set` starts no stub, the failure
  quotes the lines and the stub events as every failure of the module does
  (`failure` in `tools/hil/src/suite/time.ts`), and `time-rule` and
  `time-cert-dates` are skipped as today when `time-set` does not pass.

- AC-3. **A further boot is named.** Given `time-set` has started its stub,
  when it then fails at any check and the lines after the banner AC-1 read
  hold another boot banner, then the failure message also holds `the board
  booted again after time-set's stub started:` followed by the first such
  banner line. A failure with no such banner gains no such text. This adds
  to the message only: no outcome changes, and a test that passes passes as
  before.

- AC-4. **Tests.** Given the unit tests of `tools/hil/`, when `pnpm test`
  runs, then these hold. They run the suite through the helpers of
  `tools/hil/test/time.test.ts` over the fakes of `tools/hil/test/fakes.ts`.
  - (a) **The healthy script.** The `timeSet` part of `timeBoard` in
    `tools/hil/test/fakes.ts` gains, right after its `"reboot"`, the boot
    of the write: `banner(sha)`, `tzLine("boot", "none", "-", 0)` and
    `screenNone`, before the placement and push lines it holds today. The
    existing test "run after reset-button, in order, and all pass on a
    healthy board" keeps passing, and so do the healthy whole-suite runs of
    `tools/hil/test/network.test.ts` and `tools/hil/test/run.test.ts`.
  - (b) **The order.** A test records `board.lines().length` and the
    options of each call of `board.relay.start` (the `run` helper's relay
    or a wrapper of it). On the healthy script, when `time-set`'s stub is
    started (the first start whose options have `time` set), the lines the
    board had read by then hold, after the last boot banner among them, a
    `tz source=boot state=none` line and a `screen source=boot state=none`
    line, and that banner comes after the `"reboot"` of `time-set`'s write
    (it is the banner the script of (a) adds). On `main` before this spec
    the same test fails: `time-set` starts its stub when `writeNetwork`
    resolves, before any line of the write's boot is read, so the last
    banner then read is `reset-button`'s.
  - (c) **The failures of AC-1 and AC-2.** With the banner (a) adds left
    out, `time-set` fails with `no boot banner after the network write`;
    with that boot's tz line made `tzLine("boot", "loaded", "Asia/Kolkata",
    19800)` it fails with `already holds a stored rule`; with that boot's
    screen line made a `screen source=boot state=applied` line it fails
    with `already holds a stored screen`. In each of the two cases of AC-2
    no stub whose options have `time` set was started, and `time-rule` and
    `time-cert-dates` are `skip`.
  - (d) **The further boot of AC-3.** With a `banner(sha)` line put into
    the `timeSet` part after the lines (a) adds and the push line removed,
    `time-set` fails with `no screen source=push state=applied` and its
    message holds `the board booted again after time-set's stub started:`;
    the failure of the existing test that removes the push line, with no
    such banner, does not hold that text.
  - (e) **The tests the added lines move.** The existing test "retains
    reset-button's actual write-back readiness across the three time tests"
    in `tools/hil/test/run.test.ts` finds `reset-button`'s write-back boot
    by the last `tz source=boot state=none` line of `bootLines`; with (a)'s
    line that is `time-set`'s, so the test finds the write-back boot by
    `reset-button`'s own lines instead (for example the first
    `net config=ok` line after the `reset source=button` line) and keeps
    asserting what it asserts today. The existing tests of `time-set` in
    `tools/hil/test/time.test.ts` keep their expectations: "time-set fails
    when the boot printed no banner" still fails with `no boot banner`, and
    "time-set fails when the wipe left a stored rule" still fails at the
    wipe's check. Any other test of `tools/hil/test/` that the lines of (a)
    move is brought in line without weakening what it asserts.

- AC-5. **The README.** Given `tools/README.md` describes `time-set` under
  its time tests (the item that begins "**`time-set`.**"), when this spec
  is built, then that item says that after the write the harness reads the
  boot after it, whose `tz source=boot` and `screen source=boot` lines must
  say `state=none`, and only then starts its stub, and why: a boot the
  harness has not read could reach the stub and store the screen and the
  rule, and the push would then be answered `state=unchanged`. It names the
  failures of AC-2 and the further-boot text of AC-3. The rest of the item
  and of the section stays as it is.

## 4. Interfaces and files

Sensitive paths the implementation changes or adds (all under the
sensitive tools/hil/ directory):

- `tools/hil/src/suite/time.ts`: `timeSet` reads the boot after its write
  and judges it before it starts its stub (AC-1, AC-2), reads its waits
  from that boot's banner (AC-1), and names a further boot in its failure
  (AC-3).
- `tools/hil/test/fakes.ts`: the `timeSet` part of `timeBoard` gains the
  boot of the write (AC-4 a).
- `tools/hil/test/time.test.ts`: the tests of AC-4 (b), (c) and (d).
- `tools/hil/test/run.test.ts`: the test of AC-4 (e), whose search for
  `reset-button`'s write-back boot the added lines make false.
- `tools/hil/test/`: the directory that holds any other test of the
  harness that the lines of AC-4 (a) move (AC-4 e).

Not sensitive:

- `tools/README.md`: the item on `time-set` (AC-5).

Unchanged, and named here without backticks so that the scope gate does
not read them as listed: tools/hil/src/run.ts (`writeNetwork`),
tools/hil/src/docker.ts and tools/hil/src/reader.py (the serial reader),
tools/hil/src/relay-stub.ts, tools/hil/src/suite/provisioning.ts,
tools/hil/board.json, the HIL workflow under .github/, the firmware and the
relay stub's crate.

The marks on spec 247 AC-12, spec 416 AC-3 and spec 484 AC-6 are written
by this spec's own pull request, not by the implementation.

**The tests that pin what this spec changes.** Searched: the tests that
name spec 247, 416 or 484 (tools/hil/test/time.test.ts, portal.test.ts,
cli.test.ts, run.test.ts, network.test.ts and relay-stub-process.test.ts);
the uses of the `timeSet` script and of `tz source=boot state=none`,
`screen source=boot state=none` and `state=unchanged` in tools/hil/test/;
and the tests that read tools/README.md, none of which reads the HIL time
paragraphs. One existing test holds an assertion the change makes false:
the write-back test of `tools/hil/test/run.test.ts` (AC-4 e), whose
`findLastIndex` of the tz line moves onto the line AC-4 (a) adds. The
tests of `time-set` in `tools/hil/test/time.test.ts` edit the script by
patterns (`tz source=relay`, `screen source=push`, `panelator time `,
`module=clock x=0`, status lines) that the added lines do not match, and
keep their expectations; that file gains the tests of AC-4 (b) to (d). The
assertions of spec 484 in run.test.ts and network.test.ts read the order
of the rig's `start`, `stopAll` and image writes, which this spec does not
change.

## 5. Verification

- **Tests that `pnpm test` runs** (CI's required `test` check carries
  them): the tests of AC-4 (b) to (d) in `tools/hil/test/time.test.ts`, the
  test of AC-4 (e), and the existing tests of the harness, which keep
  passing with the lines of AC-4 (a).
- **The implement stage** runs the test of AC-4 (b) once on the tree with
  the fake script of AC-4 (a) and before it changes
  `tools/hil/src/suite/time.ts`, and reports in the pull request's
  description that it fails there, with the lines it printed. The review
  reads that report as a claim; the criterion does not rest on it, since
  AC-4 (b) states the order on `main` and the review can read it from
  `timeSet` on `main`, which calls `restart` right after
  `board.writeNetwork()`.
- **The review, by reading the head and the diff:** in
  `tools/hil/src/suite/time.ts`, `timeSet` reads a boot banner from `mark`,
  then that boot's tz and screen lines, and judges both, all between its
  `board.writeNetwork()` and its `restart`, with no other start of a stub
  between (AC-1, AC-2); its waits for the push, the placement line and the
  time line read from that banner (AC-1); the further-boot text is added
  only to a failure (AC-3); the diff changes none of the files section 4
  names as unchanged; `tools/README.md` reads as AC-5 asks.
- **On the rig.** The HIL workflow's run for the implementation pull
  request runs the suite on the board as for any change to tools/hil/. Its
  passing shows `time-set` still passes with the read of the boot before
  its stub. It cannot show that the failure no longer happens, since the
  failure needs a further reset whose source is not known; the tests of
  AC-4 hold the order instead. No on-panel or optical check is asked.

## 6. Open decisions

None.
