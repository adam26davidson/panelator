# 416. `tools/README.md` documents the HIL time tests of spec 247

Status: written 2026-12-24 for issue #1092. It marks as amended
[spec 247](../247-firmware-board-time/spec.md) AC-13 (`tools/README.md` joins
the documents that criterion names; AC-1 here). Spec 247 is built (its issue
#995 is closed), and this spec's build carries out the amendment. It changes
no code, no test and no behaviour.
Class: debt. Domain: automation.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 (checks arrive with the layer; the rig's relay peer in milestone 2
is the stub) and section 7 (the board's time);
[spec 247](../247-firmware-board-time/spec.md) AC-11 (the stub's `--time`
options), AC-12 (the three HIL tests, `expected.time`, the `time` timeout)
and AC-13 (its documents);
[spec 224](../224-firmware-screen-config/spec.md) AC-20 and
[spec 235](../235-firmware-provisioning/spec.md) AC-21 (the sections of
`tools/README.md` that this one follows).

## 1. Goal

`tools/README.md` has a section for the rig tests of each earlier firmware
spec: "HIL spike measurement (spec 191)", "HIL screen tests (spec 224)",
"HIL provisioning tests (spec 235)" and the ones after them. Spec 224 AC-20
and spec 235 AC-21 asked for theirs. Spec 247 added three tests to the suite
(`time-set`, `time-rule`, `time-cert-dates`), `expected.time` and the `time`
timeout to `tools/hil/board.json`, and four options to
`tools/hil/src/relay-stub.ts`, but its documents criterion (AC-13) names only
`firmware/README.md`, `backend/crates/relay/README.md` and
`docs/widget-abi.md`. So on `main` the three tests run, and `tools/README.md`
mentions them only in passing, in the paragraph on `portal-screen`. Someone
who reads the harness's own document to learn what a failed `time-rule`
means finds nothing.

This spec adds the missing section, "HIL time tests (spec 247)", which says
what the harness on `main` does.

## 2. Out of scope

- Any change to the tests, the harness, `tools/hil/board.json`, the relay
  stub or the firmware. The section describes them as they are.
- The other documents of spec 247 AC-13. `firmware/README.md` already has the
  board's side of the three tests and `backend/crates/relay/README.md` the
  stub's options and its `time` event; the new section points to them and
  does not repeat the stub's option table.
- A test that holds the section's text in place. The earlier sections have
  none, and a wrong sentence there is found by reading, as theirs are.
- The other sections of `tools/README.md`, including the sentence on the
  time tests in "HIL portal screen (spec 280)", which stays as it is.

## 3. Acceptance criteria

In every criterion, *the source* means `tools/hil/src/suite/time.ts`,
`tools/hil/src/suite/index.ts`, `tools/hil/src/relay-stub.ts`,
`tools/hil/src/config.ts` and `tools/hil/board.json` at the head of the
implementation pull request. The criteria below give what those files say on
`main` at the time of writing (commit `dee8df1a`). The section describes the
source: where the source at the pull request's head differs from a statement
below, the section says what the source says, and the pull request's
description names the difference.

- AC-1. **The section exists, in its place.** Given `tools/README.md` on
  `main`, when the implementation merges, then the file has exactly one line
  `## HIL time tests (spec 247)`. That heading comes after the section
  "HIL provisioning tests (spec 235)" and before the heading
  `## HIL link measurement (spec 276)`, which is the order of the suite
  (the time tests follow `reset-button`) and of the spec numbers. This amends
  spec 247 AC-13: `tools/README.md` is one of that spec's documents, and this
  spec's build writes it.

- AC-2. **The three tests, their order and their skips.** Given the section,
  when a reader looks for where the tests run and when they are skipped,
  then the section says:
  - the tests are `time-set`, `time-rule` and `time-cert-dates`, in
    `tools/hil/src/suite/time.ts`, and they run in that order after the six
    provisioning tests and before `portal-screen`;
  - `time-set` starts from `reset-button`, `time-rule` from `time-set` and
    `time-cert-dates` from `time-rule`; each is skipped with the message
    `<name> did not pass`, naming the test it starts from, when that test
    did not pass, and with `the run has no relay rig` when the run has none;
  - every stub the three tests start runs with `--down-rate 0`, so no filler
    is sent;
  - a failure's message is the reason, then `lines:` with the board's last
    `time`, `tz`, `relay`, `screen`, `placement`, `message` and `boot` lines
    (at most 14) and its last status line, then `stub events:` with the last
    events (at most 8) of the stubs these tests started.

- AC-3. Amended by [500-hil-time-set-reads-boot-before-stub](../500-hil-time-set-reads-boot-before-stub/spec.md) AC-5: the `time-set` item also says that the harness reads the boot after the write, with nothing stored, before it starts its stub. **What each test checks.** Given the section, when a reader looks
  for what a test checks, then the section says, for each test:
  - `time-set`: the boot after `reset-button`'s wipe printed
    `tz source=boot state=none`. The harness ends every stub, writes the
    network configuration (`board.writeNetwork()`, as `claim-claimed` does)
    and only then starts its stub, with `--push-screen` (the clock screen of
    `tools/hil/screens/clock.json`) and `--time` with the zone and rule of
    `expected.time`. It ends the stubs first because a boot the harness does
    not read, during the write, could reach a stub an earlier test left
    running and store the screen, and the push would then be answered
    `state=unchanged`. The board prints `screen source=push state=applied`
    and the clock's placement line `state=running`; then
    `time unix_ms=<n> zone=<zone> first=1`, whose `unix_ms` equals that of
    the stub's `time` event, and
    `tz source=relay state=stored zone=<zone> utc_offset_s=<offset>`. Of the
    three status lines read after the tz line, the second and third say
    `clock=set`, `utc_offset_s=<offset>`, `screen=config` and a `unix_s`
    within `tolerance_s` of the host's clock when the line was read. The
    clock's calls rise from the first to the third by
    `expected.screens.hz` times the seconds between them, within
    `expected.screens.calls_slack`.
  - `time-rule`: the harness builds the rule
    `<+00>0<+01>-1,<d>/<hh>:<mm>:<ss>,<e>/0`, whose daylight time starts at
    `T`, the host's time plus 60 s rounded up to a second (`d` is `T`'s day
    of the year counted from 0, `hh:mm:ss` its UTC time, `e` is
    (`d` + 182) mod 365), and restarts the stub with `--time`, that rule and
    the zone `Etc/Panelator-Test`. The board prints `time ... first=0` and
    `tz source=relay state=stored zone=Etc/Panelator-Test utc_offset_s=0`.
    Every status line read before `T` says `utc_offset_s=0`, and at least
    one must be read; the first status line read 3 s or more after `T` says
    `utc_offset_s=3600`; the test fails when no such line has come by 90 s
    after `T`. The harness then ends the stub and resets the board: the boot
    prints `tz source=boot state=loaded zone=Etc/Panelator-Test` and its
    first status line says `clock=unset`.
  - `time-cert-dates`: the harness reads `notAfter` of the stub's
    `server.pem` and starts the stub with `--time`, zone `UTC`, rule `UTC0`
    and `--time-start-ms` one day past it. The board, just reset, connects
    (the first connection of a boot is not checked against the dates) and
    prints `time ... first=1` with a `unix_ms` at or past that start, and a
    `tz source=relay` line with zone `UTC` and `utc_offset_s=0`. The harness
    restarts the stub with the same certificate and `--time` from the host's
    clock: the board prints two `relay state=retry ... error=cert` lines and
    no `relay state=connected`, and the stub prints no `hello` event. The
    harness resets the board: it connects, and prints `time ... first=1`
    with the host's time (within `timeouts_s.time` seconds of the stub's
    `time` event). The harness restarts the stub once more and the board
    connects again, the certificate's dates now holding the clock's time.
    The board is left with the rule `UTC0` stored.
  The section also says what a pass does not show: the rig has no panel
  (`hardware/status.yaml`), so no test checks light, and that the clock draws
  a given time as the golden frames say is `golden-frames`'s.

- AC-4. **`board.json`.** Given the section, when a reader looks for the
  configuration, then the section says that `tools/hil/board.json` has
  `expected.time` with `zone` (`Asia/Kolkata`) and `rule` (`IST-5:30`), which
  `time-set` has the stub send; `utc_offset_s` (19800), the offset of that
  rule, which the tz line and the status lines must show; and `tolerance_s`
  (2), how far the board's `unix_s` may be from the host's clock. It says
  that `timeouts_s.time` (10) is how long the harness waits for the board's
  `time` and `tz` lines, and that the tests also use the timeouts
  `reconnect`, `screen_apply`, `status` and `reset`, and
  `expected.screens` (the clock's module, rate and slack). It does not say
  the harness refuses a `board.json` without these fields: `loadConfig`
  checks only the link figures.

- AC-5. **The stub's options.** Given the section, when a reader looks for
  how the harness passes the time options, then the section says that
  `StubOptions` in `tools/hil/src/relay-stub.ts` has `time`, `timeStartMs`,
  `timeZone` and `timeRule`; that `serveArgs` passes them as `--time`,
  `--time-start-ms`, `--time-zone` and `--time-rule`, each only when set;
  which of them each test uses (`time-set`: `--push-screen`, `--time`,
  `--time-zone`, `--time-rule`; `time-rule`: `--time`, `--time-zone`,
  `--time-rule`; `time-cert-dates`: the same three, and `--time-start-ms` on
  its first stub only); and that the options' meaning, their defaults and
  the stub's `time` event are in `backend/crates/relay/README.md`.

- AC-6. **Nothing else changes.** Given the implementation pull request,
  when its changed files are listed, then the list is `tools/README.md`
  alone, and its diff adds the section of AC-1 and changes or removes no
  other line of the file.

## 4. Interfaces and files

- `tools/README.md` — the new section (AC-1 to AC-5). It is the only file
  the implementation changes (AC-6), and it is not a sensitive path.

The implementation changes no sensitive path. The harness's sources and
configuration under tools/hil/ (the time suite, the suite's index, the stub's
interface, the configuration reader and board.json) are sensitive and are
read only: the section describes them.

Tests. The searches for tests that pin this change found none to change.
The tests that name spec 247 (tools/hil/test/time.test.ts,
tools/hil/test/portal.test.ts and tools/hil/test/cli.test.ts) assert the
harness's behaviour, which stays as it is, and none asserts spec 247 AC-13.
Two test files read or name this README: tools/scheduler/test/credentials.test.ts
reads the JSON policy that follows the sentence on aws_scale, which AC-6
leaves untouched, and tools/scheduler/test/plan-input.test.ts uses the path
as a fixture name in a temporary tree. No test asserts the headings of the
HIL sections.

This spec's own pull request writes the mark on
[spec 247](../247-firmware-board-time/spec.md) AC-13 and the bullet in the
parent's Children section.

## 5. Verification

No stage needs the rig, and no stage runs a command to judge a criterion.

- The review stage judges AC-1 by reading `tools/README.md` at the pull
  request's head: one line `## HIL time tests (spec 247)`, after the
  paragraphs of "HIL provisioning tests (spec 235)" and before
  `## HIL link measurement (spec 276)`.
- The review stage judges AC-2 to AC-5 by reading the section beside the
  source (the five files named at the top of section 3) at the pull
  request's head: each statement of the section agrees with the source, each
  thing AC-2 to AC-5 list is said, and a difference between this spec and
  the source is named in the pull request's description.
- The review stage judges AC-6 on the list of changed files and the diff the
  scheduler hands it: the list is `tools/README.md` alone, and every changed
  line is an added line inside the new section, or a blank line beside it.
- CI's required `test` check passes on the pull request. No test reads the
  section, so that check holds no criterion of this spec; it shows that the
  change broke nothing.

## 6. Open decisions

None.
