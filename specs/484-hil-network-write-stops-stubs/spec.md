# 484. HIL harness: the mid-run network write ends every relay stub before it writes

Status: written 2026-12-26 for issue #1406, a bug in the test equipment of
the v0 build design's `firmware-provisioning` part; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended one unit of
[235-firmware-provisioning](../235-firmware-provisioning/spec.md): AC-19 (by
AC-1 here). Spec 235 is built (issue #444 closed), so the mark is plain and
this spec's build carries it out.
Class: bug. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Firmware is tested on the board" and "In milestone 2 the rig's
relay peer is the stub");
[spec 235](../235-firmware-provisioning/spec.md) AC-19 b (the write of the
network configuration in the middle of a run), AC-18 (what the stub sends
after a valid `auth`) and AC-20 (the tests `claim-claimed` and
`reset-button`);
[spec 247](../247-firmware-board-time/spec.md) (the test `time-set`).

## 1. Goal

The harness writes the board's network configuration in the middle of a
run (`board.writeNetwork()`, spec 235 AC-19 b). The write resets the board
twice: once when the flasher finishes and once when the serial reader
reopens the port with a reset. The harness reads nothing of the boot
between the two. When that boot lasts long enough to join WiFi, it connects
to whatever relay stub still runs, and the stub does to it what its options
say (spec 235 AC-18).

`time-set` failed this way in hil run 50215242356: the unread boot reached
`claim-claimed`'s stub, which pushes a screen, the board stored it, and
`time-set`'s own push was answered `state=unchanged`. `time-set` now ends
every stub before its write. Two other writes on `main` do not:

- `claim-claimed` writes while `reset-relay`'s stub runs, started with
  `--factory-reset`. An unread boot that reaches it is told to erase its
  configuration, and the test then waits for a claim line from a board that
  has no network.
- `reset-button`'s write-back runs while `claim-claimed`'s stub runs,
  started with `--push-screen`. An unread boot that reaches it stores the
  screen. `time-set`'s later write replaces only the network configuration,
  so the stored screen stays and `time-set` fails as it did before.

Neither has been seen to fail; both follow from the order of the stubs and
the writes. Which of them happens depends on how long the unread boot
lasts, so a run would fail at random.

After this spec the write itself ends every stub before it touches the
board. No caller can leave one running, the callers that exist need no stop
of their own, and a test added later gets the same protection.

## 2. Out of scope

- The two resets of the write, and reading the boot between them. The
  harness still does not read that boot; with no stub running it has no
  relay peer to reach.
- The firmware, the relay stub's program (backend/crates/relay-stub) and
  what the stub sends (spec 235 AC-18, spec 470).
- How the relay rig ends a stub. `stopAll` stays as it is: it kills every
  stub the run started and waits for each to end (tools/hil/src/relay-stub.ts).
  A stub the write ends is killed, not asked to stop, so whatever a stub
  prints only when it is ended by `SIGTERM` is not among its events. That
  is already so on `main` for `claim-claimed`'s last stub, which
  `time-set`'s stop kills. A test that wants a stub's closing events ends
  the stub itself before the write, as `claim-code` does.
- The backend that `provision-claim-push` starts in place of a stub. That
  test stops its backend before its write-back, and its backend is not a
  stub of the relay rig.
- `board.reset()`, which resets the board once and whose boot the harness
  reads.
- The order, names and expectations of the HIL tests, and what each test's
  result says.

## 3. Acceptance criteria

- AC-1. **The write ends every stub first.** Given a flashing run that has
  a network configuration to write, when a test calls
  `board.writeNetwork()`, then the run's `writeNetwork` in
  `tools/hil/src/run.ts` calls the relay rig's `stopAll` and waits for it
  before it does anything else to the board or the rig: before the image
  file is made again, before the console is closed, and before the
  flasher's `writeImage` is called. It does so on every call, whether or
  not a stub runs. Nothing in `writeNetwork` starts a stub, so from the
  stop until the console has been reopened with its reset no stub of the
  run is running. The rest of the write is unchanged: the image file is
  made, the console is closed, the image is written, the file is removed
  and the console is reopened with a reset whatever the write's outcome. A
  run with no network configuration to write is refused first, with the
  error it gives today, and stops nothing.

- AC-2. **A stop that fails writes nothing.** Given `stopAll` rejects, when
  `board.writeNetwork()` is called, then `writeNetwork` rejects with that
  error, no image file is made, the console is not closed and the flasher's
  `writeImage` is not called. The callers already report a write that
  rejects (`claim-claimed` fails; a write-back adds "the network
  configuration was not written back, the board is left unprovisioned" to
  its test's outcome), and they are not changed for this.

- AC-3. **A test's remembered stub may have been ended by the write.**
  Given a suite module remembers the stub it started last (`state.stub` of
  tools/hil/src/suite/provisioning.ts, `running` of
  tools/hil/src/suite/time.ts) and a write has ended that stub, when the
  module's `restart` runs next, then it does not fail with "the stub did
  not stop on SIGTERM" and it starts the new stub. This holds on `main`
  without a change to either module or to the rig: a stub process that has
  ended ignores `signal`, and its `exited` answers true at once. A test
  holds it against the process rig itself: over a stand-in executable that
  prints one `listening` event and then waits (as one process, so that
  killing it leaves none behind), `processRelayRig`'s `start` returns a
  stub; after `stopAll` has resolved, `signal("SIGTERM")` on that
  stub does not throw and `exited(0)` resolves true. The test makes its
  executable in a temporary directory and removes the directory when it
  ends, also when it fails.

- AC-4. **The callers make no stop of their own for the write.** Given the
  stop is part of the write, when the suite is read, then `time-set` no
  longer calls `relay.stopAll()` before `board.writeNetwork()`, and the
  comment above that call in `tools/hil/src/suite/time.ts` (why no stub may
  run during the write, with hil run 50215242356) is moved to
  `writeNetwork` in `tools/hil/src/run.ts`, reworded to speak of every
  write. `claim-claimed`, `reset-button`'s write-back and the write-backs
  of `portal-screen`, `portal-join` and `provision-claim-push` call
  `board.writeNetwork()` as they do today and gain no stop. The `restart`
  functions of the suite modules keep their own `stopAll` before they start
  a stub; that stop is for the start, not for the write.

- AC-5. **Tests of the write.** Given the unit tests of `tools/hil/`, when
  `pnpm test` runs, then these hold. The tests run the harness's own
  `writeNetwork` through `runHil` with the fakes of
  `tools/hil/test/fakes.ts`; the fake relay rig's `start` and `stopAll`
  calls and the fake flasher's image writes are read from one ordered
  record (the fake flasher's `order` list, to which the tests or the fakes
  add an entry for each `start` and each `stopAll` of the fake relay rig).
  - (a) **One write.** A run whose only test starts a stub through
    `board.relay.start` and then calls `board.writeNetwork()` leaves one
    image write in the record, and between the start and that write the
    record holds a `stopAll` and no other `start`. A reset open of the
    console follows the image write. (The run's own `stopAll` when its
    tests are over comes later in the record and is not what the test
    looks for.) On `main` before this spec the same run leaves the start
    and then the image write with no `stopAll` between them, so this test
    fails there.
  - (b) **A stop that fails.** In the same run with a relay rig whose
    `stopAll` rejects, the fake flasher records no image write, and the
    test's outcome in the run's result is `fail` with a message that holds
    the rejection's text.
  - (c) **The whole suite.** In a run of the whole suite on the healthy
    script that passes (the run of the existing test "flashes the NVS image
    with the image under test, deletes it, stops the stubs and publishes no
    value" in `tools/hil/test/network.test.ts`, or one like it), every
    image write in the record has a `stopAll` before it with no `start`
    between that `stopAll` and the write, and at least one image write in
    the record comes after a `start`, so the assertion cannot hold on an
    empty record. The run's outcome stays `pass`.
  - (d) **The test of `time-set`'s own stop goes.** The test "time-set
    stops every stub before it writes the network configuration, so no
    unread boot reaches an earlier test's stub" in
    `tools/hil/test/time.test.ts` is removed: it asserts a stop that
    `time-set` no longer makes, and that file's stand-in for `writeNetwork`
    is not the harness's. What it held is held for every write by (a) and
    (c). The other tests of that file keep passing; what only the removed
    test used may go with it.
  - (e) AC-3's test of the process rig.

- AC-6. Amended by [500-hil-time-set-reads-boot-before-stub](../500-hil-time-set-reads-boot-before-stub/spec.md) AC-5: the paragraph on `time-set` gains the read of the boot after the write and no longer stays as it is. **The README.** Given `tools/README.md` describes the write under
  "The mid-run network write", when this spec is built, then that paragraph
  says that the write first ends every relay stub, and why: the write
  resets the board twice, the harness does not read the boot between the
  two, and a stub left running could be reached by that boot and do to the
  board what its options say (erase its configuration, or push a screen the
  board then stores). It says that a test therefore starts the stub it
  needs after the write. The paragraph on `time-set` there stays as it is:
  "The harness ends every stub, writes the network configuration … and only
  then starts its stub" is still what happens, the stop now being part of
  the write (spec 416 AC-3 is unchanged).

## 4. Interfaces and files

Sensitive paths the implementation changes or adds (all under the
sensitive tools/hil/ directory):

- `tools/hil/src/run.ts`: `writeNetwork` stops every stub first (AC-1,
  AC-2) and carries the comment (AC-4).
- `tools/hil/src/suite/time.ts`: `time-set`'s own stop and its comment are
  removed (AC-4).
- `tools/hil/test/run.test.ts`: the tests of AC-5 (a) and (b).
- `tools/hil/test/network.test.ts`: the assertion of AC-5 (c).
- `tools/hil/test/time.test.ts`: the test AC-5 (d) removes.
- `tools/hil/test/fakes.ts`: the fake relay rig, where the implementation
  has it record its `start` and `stopAll` calls in the ordered record, or
  reject a `stopAll` (AC-5).
- `tools/hil/test/`: the directory that holds the test file of AC-3's
  process-rig test, whose name the implementation chooses, and any other
  test file of the harness that the tests of AC-5 turn out to need.

Not sensitive:

- `tools/README.md`: the paragraph "The mid-run network write" (AC-6).

Unchanged, and named here without backticks so that the scope gate does
not read them as listed: tools/hil/src/suite/provisioning.ts (its `restart`
and the stub its state remembers work as they are, AC-3), tools/hil/src/relay-stub.ts (the
rig's `stopAll` and the stub process), tools/hil/src/board.ts (the
signature of `writeNetwork` on the board), the portal and claim-push suite
modules, tools/hil/board.json, the HIL workflow under .github/, the
firmware and the relay stub's crate.

The mark on spec 235 AC-19 is written by this spec's own pull request, not
by the implementation.

**The tests that pin what this spec changes.** Searched: the tests that
name spec 235 (tools/hil/test/provisioning.test.ts, network.test.ts,
portal.test.ts and firmware-net.test.ts), the uses of `writeNetwork`,
`stopAll` and `stoppedAll` in tools/hil/test/, and the tests that read
tools/README.md (tools/hardware-check/test/unit-acceptance.test.ts and
tools/recovery/test/absence.test.ts, neither of which reads the HIL
paragraphs). One test holds an assertion this spec makes false: the test of
`time-set`'s own stop in `tools/hil/test/time.test.ts` (AC-5 d). The
assertions on `stoppedAll` in tools/hil/test/run.test.ts, network.test.ts
and provision-claim-push.test.ts ask only for one stop or more and stay
true. The tests of the suite modules (provisioning.test.ts, time.test.ts,
portal.test.ts, portal-join.test.ts) give the board a stand-in for
`writeNetwork` and count its calls; the number of calls does not change.

## 5. Verification

- **Tests that `pnpm test` runs** (CI's required `test` check carries
  them): the tests of AC-5 (a) to (c) and (e) in tools/hil/test/, and the
  existing tests of the harness, which keep passing with AC-5 (d)'s test
  removed.
- **The implement stage** runs the test of AC-5 (a) once on the tree before
  it changes `tools/hil/src/run.ts` and reports in the pull request's
  description that it fails there, with the order it printed. The review
  reads that report as a claim; the criterion does not rest on it, since
  AC-5 (a) states the order on `main` and the review can read it from
  `writeNetwork` on `main`.
- **The review, by reading the head and the diff:** in
  `tools/hil/src/run.ts`, the first thing `writeNetwork` does after its
  refusal of a run with no network configuration is to await the relay
  rig's `stopAll`, with nothing between that and the write that starts a
  stub (AC-1), and no `try` around the stop that would let the write go on
  after a rejection (AC-2); in `tools/hil/src/suite/time.ts`, the body of
  `time-set` has no `stopAll` between its `mark` and its
  `board.writeNetwork()` (AC-4); the diff changes none of the files section
  4 names as unchanged; `tools/README.md` reads as AC-6 asks.
- **On the rig.** The HIL workflow's run for the implementation pull
  request runs the suite on the board as for any change to tools/hil/. Its
  passing shows the suite still runs with the stop inside the write. It
  cannot show that the unread boot no longer reaches a stub, because that
  boot is not read and the failure needs a boot of a particular length;
  the tests of AC-5 hold the order instead. No on-panel or optical check
  is asked.

## 6. Open decisions

None.
