# 556. `tools/README.md` places each HIL test by its neighbours in the suite

Status: written 2026-12-27 for issue #1724. It marks no other spec: the
criteria of the specs whose sections it corrects already say where their
tests run (spec 280 AC-9 and spec 309 AC-6 carry the marks of specs 294 and
444 on the suite's last place), and only the text of `tools/README.md` lags
behind them. It changes no code, no test and no behaviour.
Class: debt. Domain: automation.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 (checks arrive with the layer);
[spec 191](../191-runtime-spike-measurement/spec.md) AC-15,
[spec 235](../235-firmware-provisioning/spec.md) AC-20 and AC-21,
[spec 280](../280-hil-portal-screen/spec.md) AC-9,
[spec 309](../309-hil-claim-push-frame/spec.md) AC-6 and AC-13,
[spec 376](../376-firmware-assets/spec.md),
[spec 416](../416-tools-readme-hil-time-tests/spec.md) (the section "HIL
time tests (spec 247)", which already places its tests by their neighbours)
and [spec 444](../444-internal-ram-margin/spec.md) AC-6 (`internal-ram` is
the suite's last test).

## 1. Goal

`suite` in `tools/hil/src/suite/index.ts` on `main` runs, in this order:
`boot-banner`, `panel-boot`, `runtime-boot`, `golden-frames`,
`call-budget`, `frame-rate`, `runtime-steady`, `wifi-join`, `net-cores`,
`relay-connect`, `relay-traffic`, `relay-reconnect`, `spike-load`, the
screen tests (spec 224), the four asset tests (spec 376), the six
provisioning tests (spec 235), the three time tests (spec 247),
`portal-screen` (spec 280), `portal-join` (spec 294),
`provision-claim-push` (spec 309) and `internal-ram` (spec 444).

Each rig spec added its tests and its own section of `tools/README.md`
without correcting the position sentences of the sections before it. So
on `main` the HIL sections contradict the suite and each other:

- "HIL spike measurement (spec 191)" says `tools/hil` runs `spike-load`
  "last in the suite", while twenty-odd tests follow it;
- "HIL provisioning tests (spec 235)" says the six tests "run after the
  screen tests", which is true but leaves out the four asset tests between
  them, and calls its sixth test, `reset-button`, "the last test";
- "HIL portal screen (spec 280)" says `portal-screen` "runs last", while
  `portal-join`, `provision-claim-push` and `internal-ram` follow it;
- "HIL provision, claim and push (spec 309)" says `provision-claim-push`
  "is the suite's last test", while `internal-ram` follows it, as the
  harness paragraph at the top of the file says ("The last test,
  `internal-ram` (spec 444)").

The issue cites the first three; the fourth is the same defect, made stale
by spec 444 after the issue's evidence was gathered (the issue relies on
that sentence as true), and it falls under the issue's rule for the fix.
This spec rewrites those sentences so that each places its test by the
test or group before it and the test or group after it in `suite`, and the
word "last" stands only beside `internal-ram`, the one test that is last.
A later rig spec that appends a test then makes no earlier sentence false,
except the one about the last test.

## 2. Out of scope

- Any change to the suite's order, to a test, to `tools/hil/` or to any
  other code, test or fixture.
- Sentences that already place their test correctly by its neighbours:
  "HIL screen tests (spec 224)" (after `spike-load`), "HIL time tests (spec
  247)" (after the six provisioning tests and before `portal-screen`),
  `portal-join` (after `portal-screen`), "HIL asset tests (spec 376)" (after
  `screen-offline`), and the harness paragraph's sentence on `internal-ram`.
- The comment at the head of tools/hil/src/suite/provisioning.ts ("The last
  writes the network configuration back"), which speaks of the last of the
  six provisioning tests within that file and is true.
- Every other sentence of the sections named in section 1, and every other
  section of `tools/README.md`.

## 3. Acceptance criteria

- AC-1. **`spike-load`.** Given the section "HIL spike measurement (spec
  191)" of `tools/README.md`, when the implementation lands, then its first
  sentence says that `tools/hil` runs the test `spike-load` after
  `relay-reconnect` and before the screen tests of spec 224, in place of
  "last in the suite", and the rest of the section (from "it judges one
  window" on) is unchanged.
- AC-2. **The six provisioning tests.** Given the bullet "**The six tests**"
  of the section "HIL provisioning tests (spec 235)", when the
  implementation lands, then:
  - it says the six tests run after the four asset tests of spec 376 (which
    follow the screen tests of spec 224) and before the three time tests of
    spec 247, in place of "run after the screen tests";
  - the sentence "The last test writes the network configuration back
    whatever its outcome, so a run ends with a provisioned board." names
    the test as the sixth, `reset-button`, instead of "The last test", and
    keeps the rest of the sentence as it is;
  - the rest of the bullet (each test's description, `board.json`'s
    `expected.provisioning` and timeouts) is unchanged.
- AC-3. **`portal-screen`.** Given the first paragraph of the section "HIL
  portal screen (spec 280)", when the implementation lands, then it says
  `portal-screen` runs after the three time tests of spec 247 (which follow
  the six provisioning tests, start from `reset-button`'s wipe and write the
  network configuration themselves) and before `portal-join` of spec 294,
  in place of "runs last, after the six provisioning tests and the three
  time tests of spec 247 (which start from `reset-button`'s wipe and write
  the network configuration themselves)", and the rest of the paragraph
  (from "and is skipped with a message" on) is unchanged.
- AC-4. **`provision-claim-push`.** Given the first paragraph of the
  section "HIL provision, claim and push (spec 309)", when the
  implementation lands, then it says `provision-claim-push` runs after
  `portal-join` and before `internal-ram` of spec 444, the suite's last
  test, and is milestone 3's proof, in place of "is the suite's last test,
  after `portal-join`, and milestone 3's proof", and the rest of the
  paragraph is unchanged.
- AC-5. **"Last" stands only beside the last test.** Given
  `tools/README.md` after the implementation, when it is searched without
  regard to case for the phrases "runs last", "last in the suite",
  "suite's last test" and "the last test", then they occur exactly twice,
  both in a sentence that names `internal-ram`: the harness paragraph's
  "The last test, `internal-ram` (spec 444)" (unchanged) and AC-4's
  sentence.
- AC-6. **Documentation only.** Given the implementation pull request,
  when its changed files are listed, then the only file it changes is
  `tools/README.md`, and every change there is one that AC-1 to AC-4 ask
  for.

## 4. Interfaces and files

- `tools/README.md`: the sections "HIL spike measurement (spec 191)"
  (AC-1), "HIL provisioning tests (spec 235)" (AC-2), "HIL portal screen
  (spec 280)" (AC-3) and "HIL provision, claim and push (spec 309)" (AC-4).

No sensitive path changes: the implementation reads tools/hil/src/suite/index.ts
for the order and changes nothing under tools/hil/. The spec amends no
criterion of another spec. The searches for tests that pin the changed text
(the file name `tools/README.md` in the test files of `tools/`, `agents/`
and `web/`, and the literals "runs last", "last in the suite", "suite's
last test", "The last test" and "run after the screen tests") found tests
that read other parts of the file (tools/recovery/test/absence.test.ts,
tools/recovery/test/runbook-inactive.test.ts,
tools/hardware-check/test/unit-acceptance.test.ts,
tools/scheduler/test/profiles.test.ts and
tools/scheduler/test/credentials.test.ts) and one test title, "run after
the screen tests, in order, ..." in tools/hil/test/provisioning.test.ts,
which describes the suite and stays true; none asserts a sentence this spec
changes, so no test changes.

## 5. Verification

- The review reads the four sections in the pull request's diff against
  `suite` in tools/hil/src/suite/index.ts at the head and judges AC-1 to
  AC-4: each test or group named before and after is the one beside it in
  the array.
- The review judges AC-5 by reading `tools/README.md` at the head: of the
  five occurrences of the phrases on `main` (the harness paragraph, "HIL
  spike measurement", the provisioning bullet, "HIL portal screen" and
  "HIL provision, claim and push"), AC-1 to AC-3 remove three and AC-4
  rewrites one into the sentence that names `internal-ram`, which leaves
  two. Each paragraph of the file is a single line, so line wrapping does
  not hide an occurrence.
- The review judges AC-6 on the list of changed files it is handed.
- The implement stage runs `pnpm test:affected` once the change is
  committed and reports its output in the pull request's description; the
  diff touches no test, and CI's required `test` check runs the whole
  suite on the pull request, which is not documentation only.

## 6. Open decisions

None.
