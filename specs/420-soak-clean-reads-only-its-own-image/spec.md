# 420. A soak is unclean only for a run that judged its own image

Status: written 2026-12-24 for issue #1136. Amends
[070-test-board](../070-test-board/spec.md) AC-9 (which entries' outcomes
`soak.clean` reads), marked there. Spec 070 is built (issue #132 is closed),
so the mark is the plain one and this spec's own build changes the code.
Class: bug. Domain: automation (sensitive path, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board") and section 13 (the promotion
criteria are left to the builder); [spec 070](../070-test-board/spec.md) AC-9
(how a release's `soak` is derived), AC-10 criterion 3 (`soak_clean`) and
section 8 (the HIL result: `firmware_sha` is the commit whose build is on the
board after the run);
[spec 106](../106-firmware-project-and-hil/spec.md) AC-12 step 6 (a run that
does not store its image flashes the last-good image back);
[spec 255](../255-soak-reset-count-survives-reflash/spec.md) AC-5 (the soak's
reset count, read from the same entries) and section 2, which reported this
flaw as a finding; [spec 276](../276-hil-degraded-link-is-the-rigs/spec.md)
AC-7 (the outcome `rig`).

## 1. Goal

Spec 070 AC-10 promotes a beta firmware build to stable only when its soak
was clean (`soak_clean`: `soak.clean` is true and `soak.resets` is 0). Spec
070 AC-9 builds a release's soak from every HIL entry, of any `kind`,
completed after the release's own `main` result, whose `firmware_sha` is the
release's `sha`, and sets `clean` to false when any of them has an `outcome`
other than `pass`.

Between runs the board runs `main`'s last passing image, which is the soaking
release's. A `pr` run flashes its own image, runs the suite, and flashes the
last-good image back (spec 106 AC-12 step 6); so does a `main` run that
fails. The result then reports the board as it is after the run, with the
last-good commit as `firmware_sha` (spec 070 section 8), and keeps its own
`outcome`, which describes the image the run tested. A `pr` or `main` run
whose build job failed flashes nothing, reads the board, and ends `fail` with
the same `firmware_sha`.

So one firmware pull request whose tests fail makes the release on the board
unclean for the rest of its life, and the scheduler never promotes it, for a
fault that is the pull request's. Firmware PR runs fail often (the relay
tests on the rig, 2026-12-13), so this can stop every promotion.

The fix is in how the scheduler derives `clean`: it reads an entry's
`outcome` only when the run judged the release's image. Section 3 gives the
rule and section 5 its reasons.

## 2. Out of scope

- **The harness.** Nothing under tools/hil/ changes. A run that flashes the
  last-good image back still reports that image's commit and counts as
  `board.firmware_sha` and `board.resets`, and still reports the outcome of
  the image it tested. Spec 070 section 8 and spec 255 AC-2 ask for exactly
  this, and the reset count of spec 255 AC-5 depends on it.
- **The other parts of the soak.** `soak.started_at`, `soak.results`,
  `soak.last_at` and `soak.resets` are derived as today (spec 070 AC-9 as
  amended by spec 255 AC-5), from the same entries. A `pr` run still counts
  as one of the soak's results and still moves `last_at`: its board fields
  are a read of the release's image.
- **The promotion criteria.** The text of spec 070 AC-10 is unchanged,
  `soak_clean` included.
- **A soak run that reads no status line** (issue #1137). Its
  `firmware_sha` is null, so it is in no release's soak. That issue decides
  which release it counts against. The rule here reads the outcome of every
  entry of kind `soak` that is in a soak, so it holds whatever #1137 adds.
- **The schemas.** schemas/scheduler/firmware-release.json and
  schemas/scheduler/hil-result.json are unchanged: the `hil-read` entry
  already holds `kind`, `sha`, `outcome` and `firmware_sha`.
- **Whether a failing firmware PR run is a flake.** Spec 276 (the `rig`
  outcome) and spec 405 (the re-run of a judged result) cover that for the
  pull request's own chain.

## 3. Acceptance criteria

Terms. *A release's soak entries* are the entries of `firmware/hil-read.json`
that spec 070 AC-9 puts in its soak: completed after the release's `hil`
entry, with `firmware_sha` equal to the release's `sha`, of any `kind`. An
entry's `sha` is the commit its check run is on (the pull request's head for
a `pr` run, the pushed commit for a `main` run, `main`'s head at the time for
a `soak` run). The tests use `derive` and `criteria` directly, with entries
written as literals, as the tests of spec 255 AC-5 do.

- AC-1. **`clean` reads only the outcomes that judge the release's image.**
  A soak entry *judges the release's image* when
  - its `kind` is `soak` (the run flashed nothing and read the board as it
    was), or
  - its `sha` is the release's `sha` (the image the run tested was the
    release's own build, whatever its `kind`).

  For a beta release whose `hil` concluded `success`, `soak.clean` is
  `false` when at least one soak entry that judges the release's image has
  an `outcome` other than `pass`, and `true` otherwise, also when no soak
  entry judges the image or the soak has no entries. The `outcome` of a soak
  entry that does not judge the image (a `pr` or `main` run on another
  commit, in the soak because the harness flashed the release's image back,
  or because its build failed and it only read the board) is not read.
  `soak.started_at`, `soak.results`, `soak.last_at` and `soak.resets` are
  derived as before from every soak entry, that one included.

  The rule is applied in `derive`, which the read step calls for every beta
  release from all the entries (spec 070 AC-9). So it holds for a release
  whose `soak` an earlier tick derived as unclean from such an entry: its
  `soak.clean` is true from the first read step after this spec is deployed,
  with no migration.

  Each case below is one test of its own, in the order given, in a `describe`
  block whose title names `spec 420 AC-1`. In every case R is the release's
  `sha`, P and B are other commits, the release's `hil` entry is `{ kind:
  "main", sha: R, outcome: "pass", conclusion: "success", firmware_sha: R,
  resets: 0 }` at hour 0, and, unless the case says otherwise, there are
  passing `soak` entries with `firmware_sha` R and `resets: 0` at hours 6, 12
  and 18 and `firmware.soak_hours` is 12.

  1. Given a `pr` entry at hour 7 with `sha` P, `outcome: "fail"`,
     `conclusion: "failure"`, `firmware_sha` R and `resets: 0`, when the
     release is derived, then `soak` is `{ started_at: <hour 0>, results: 4,
     last_at: <hour 18>, resets: 0, clean: true }` and every criterion of
     spec 070 AC-10 evaluates true. And given that `pr` entry and the `hil`
     entry alone, then `soak.results` is 1 and `soak.clean` is true.
  2. Given, in place of case 1's entry, a `pr` entry with `sha` P and
     `outcome: "rig"`, or a `main` entry with `sha` B and `outcome: "fail"`,
     each with `firmware_sha` R, then `soak.clean` is true for each.
  3. Given the `soak` entry at hour 12 has `outcome: "fail"`, or `outcome:
     "rig"`, then `soak.clean` is false for each and `soak_clean` evaluates
     false.
  4. Given, in place of case 1's entry, a `main` entry at hour 7 with `sha`
     R and `outcome: "fail"`, or a `pr` entry at hour 7 with `sha` R and
     `outcome: "fail"`, each with `firmware_sha` R, then `soak.clean` is
     false for each.
  5. Given case 1's entry with `resets: 1`, then `soak.clean` is true,
     `soak.resets` is 1 and `soak_clean` evaluates false: the board fields of
     an entry that does not judge the image still count.

- AC-2. **The documents say it.** Spec 070 AC-9 carries the mark of this
  spec (written by this spec's pull request). In `tools/README.md`, the
  bullet "The scheduler." of the section "HIL link measurement (spec 276)" no longer
  says that a `rig` run on `main` is "not a pass for promotion or a clean
  soak". It says instead that a `rig` run on `main` is not re-run and is not
  a pass for promotion, and that a run's `rig` or `fail` outcome makes a
  release's soak unclean only when the run is a soak run or a run of the
  release's own commit, naming spec 420. The rest of the bullet is
  unchanged.

## 4. Interfaces and files

- `tools/scheduler/src/firmware/releases.ts`: `derive` computes `clean` by
  the rule of AC-1. Its signature, the `FirmwareRelease` and `HilRead` types
  and every other field it returns are unchanged.
- `tools/scheduler/test/firmware.test.ts`: the five tests of AC-1, beside
  the tests of spec 255 AC-5, whose helpers build entries of each `kind`.
- `tools/README.md`: the sentence of AC-2.

The mark on spec 070 AC-9 is in this spec's own pull request, and the
implementation changes no spec.

The tests that pin what changes. The searches (tests naming spec 070, tests
importing or naming the releases module, and tests that assert `clean`) hit
these assertions on an unclean soak, and each holds under the new rule
because its failing entry is of kind `soak`, so none of the three files
changes: "consumes a failed soak on a former head as R's unclean soak, once"
in the scheduler's firmware-releases test; "derives nothing from a failed
main run, and marks a failed soak" in its firmware-loop test; and the `rig`
assertion at the end of "validates a rig result with cause and link, writes
its entry and the event payload, and leaves the board ok (spec 276 AC-6,
AC-8)" in the file named above, which stays as it is. No test asserts the README's sentence.

Sensitive paths: everything under tools/scheduler/ is one, and the two
backticked files above that lie under it are the only sensitive files the
implementation changes. Nothing under tools/hil/, agents/ or .github/
changes.

## 5. Design notes (agent's calls)

- **Why the outcome of a run on another commit is not read.** A result's
  `outcome` says how the image under test did; its `board` fields say what
  is on the board after the run. For a run that flashed back they describe
  two different images, and `clean` is a statement about the release's
  image. Nothing about that image is lost by not reading the outcome. When
  the flash-back fails, or the last-good image does not come up after it,
  the run ends `bricked` with `firmware_sha` null, the board leaves `ok`,
  and criterion 4 (`board_ok`) holds the release. A reset of the release's
  image is counted by `soak.resets` through the entry's `resets` and its
  `before` read (spec 255 AC-5), which this spec leaves alone.
- **Why by `sha`, and not by `kind` alone.** Reading only entries of kind
  `soak` would also drop a later `main` run on the release's own commit (a
  re-run of its HIL workflow run) that fails its suite. That run tested the
  release's image, so its failure is the release's. The entry's `sha` says
  which image a flashing run tested; a soak run tests none and reads the
  board, so its outcome is about whichever image its `firmware_sha` names.
- **Why the scheduler and not the harness.** The other way is for the
  harness to stop naming the last-good commit in a failed run's
  `firmware_sha`, so that the entry leaves the soak altogether. That would
  contradict spec 070 section 8 (`firmware_sha` is the commit on the board
  after the run), and it would remove the entry's `resets` from the count
  spec 255 AC-5 takes from it. The entry already holds everything the rule
  needs.
- **Why no ADR.** The change is a small one to one derived field, easy to
  reverse (the soak is derived again from the entries at every read step),
  and it changes none of the criteria of spec 070 AC-10.

## 6. Verification

- **Tests** (`pnpm test`, so CI's required `test` check carries them): the
  five tests of AC-1. They hold every case of AC-1 except the sentence on a
  release derived by an earlier tick, which follows from `derive` taking
  only the release and the entries; the review checks by reading that
  `derive` reads nothing of the release's stored `soak`.
- **The implement stage** runs the five new tests once against `main`'s
  `derive`, before changing it, and reports the output in the pull request's
  description: the tests of cases 1, 2 and 5 fail (each asserts `clean:
  true` for an entry `main` counts as unclean) and those of cases 3 and 4
  pass. The review reads that report as a claim; AC-1 rests on the tests.
- **The review**, by reading: the list of changed files holds the three
  files of section 4 and no other; no existing assertion in the scheduler's
  tests was removed or weakened; `tools/README.md` reads as AC-2 says; and
  spec 070 AC-9 carries the mark on `main`.

## 7. Open decisions

None.
