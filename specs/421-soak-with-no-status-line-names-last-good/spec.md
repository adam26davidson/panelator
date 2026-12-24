# 421. A soak read that sees no status line names the last-good image

Status: written 2026-12-24 for issue #1137. Amends
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md) AC-15
(the board fields of a soak run that reads no status line), marked there.
Spec 106 is built (issue #428 is closed), so the mark is the plain one and
this spec's own build changes the code.
Class: bug. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board") and section 13 (the promotion
criteria are left to the builder); [spec 070](../070-test-board/spec.md) AC-9
(a release's soak is made of the entries whose `firmware_sha` is its `sha`,
and any outcome other than `pass` makes it unclean), AC-10 criterion 3
(`soak_clean`) and section 8 (the HIL result);
[spec 106](../106-firmware-project-and-hil/spec.md) AC-11 (a run whose build
failed reads the board as a soak run does), AC-12 steps 4 and 6 (the
last-good image, and the results that already name a commit no status line
reported) and AC-15 (the soak run);
[spec 255](../255-soak-reset-count-survives-reflash/spec.md) AC-5 (an
unknown count makes `soak.resets` unknown), section 2, which reported this
flaw as a finding, and section 5 ("Unknown is not clean");
[spec 420](../420-soak-clean-reads-only-its-own-image/spec.md) AC-1 (which
entries' outcomes `soak.clean` reads) and section 2, which leaves this case
to this issue.

## 1. Goal

Every six hours a soak run reads one status line from the test board without
flashing or resetting it (spec 106 AC-15). The scheduler builds a beta
release's soak from the HIL entries whose `firmware_sha` is the release's
`sha`, and promotes the release only when that soak is clean (spec 070 AC-9
and AC-10).

A board that hangs without a watchdog reset prints nothing. The soak run
then ends `fail` with every board field `null`, `firmware_sha` included, as
spec 106 AC-15 asks. An entry with no `firmware_sha` is in no release's
soak, so the one failure a soak exists to catch counts against nothing: the
release on the hung board keeps `soak.clean: true` and `soak.resets: 0`.
When a later flashing run revives the board and soak reads pass again, the
scheduler promotes a build that hung during its soak. Spec 255 section 5
states the intent this breaks: a soak run that reads no status line is meant
to hold the build at beta.

The harness knows which image it last put on the board: the last-good image
in its cache, which every flashing run stores or flashes back (spec 106
AC-12 step 6). This spec has a run that reads the board and sees no status
line name that image's commit as `board.firmware_sha`. The entry is then in
that release's soak, with `outcome: fail` and `resets: null`, and the
scheduler's existing rules hold the release at beta. Section 5 gives the
reasons.

## 2. Out of scope

- **The scheduler's rules.** `derive` and the promotion criteria are
  unchanged, both as `main` has them and as spec 420 amends `soak.clean`.
  The scheduler gains tests only (AC-2).
- **The schemas.** schemas/scheduler/hil-result.json and
  schemas/scheduler/firmware-release.json are unchanged: `board.firmware_sha`
  is already a string or null beside null board fields.
- **A run that did not read the board.** A run that cannot take the board
  lock, a run in which the harness throws before the read ends, and the
  result the `complete-failed` command writes keep `firmware_sha: null`:
  none of them looked at the board, so none says anything about its image.
  A run whose port is not found stays `absent` (spec 106 AC-12 step 1).
- **The carried count of spec 255** (build 2, issue #1142, not yet built).
  A read that sees no status line reports `resets: null`, and that alone
  makes `soak.resets` unknown (spec 255 AC-5). This spec neither reads nor
  writes `<cache>/soak-count.json`. Both builds change the soak path of the
  harness's run module and its test file; whichever lands second rebases on
  the other, and neither changes what the other asks.
- **A flashing run.** Its results, its flash-back and the before read of
  spec 255 AC-3 are as they are.
- **Reviving a hung board.** The soak run still flashes nothing, resets
  nothing and never declares `bricked` (spec 106 AC-15).

## 3. Acceptance criteria

Terms. *The read* is the read of spec 106 AC-15: the harness opens the port
without resetting the board and waits for a status line until
`timeouts_s.soak` (20 s) has passed. A soak run makes it, and so does a run
whose build failed (spec 106 AC-11), of kind `pr` or `main`. *The last-good
image* is `<cache>/last-good/`, and *its commit* is what `readLastGood`
returns for it. Harness tests use spec 106's fakes; `L` is the commit of the
last-good image the fake rig stores.

- AC-1. **A read with no status line names the last-good image.** Given the
  read ends with no status line and a last-good image is stored, then the
  result's `board` is `{ status: "ok", firmware_sha: <the last-good commit>,
  uptime_s: null, resets: null, free_heap: null, free_psram: null }`. Given
  no last-good image is stored, or `readLastGood` returns `null` for it,
  then `firmware_sha` is `null` as before. Given a status line arrives, then
  every board field is taken from the line as before, `firmware_sha`
  included, whatever the last-good image is. Everything else in the result
  is as spec 106 AC-11 and AC-15 give it: the outcome, the tests, and no
  call of the flasher. One thing is added. In a soak run that names the
  last-good image, the message of the failed `status-line` test is
  `no status line within <n> s; board.firmware_sha names the last-good image <commit>, the image the harness last put on the board`,
  where `<n>` is `timeouts_s.soak` and `<commit>` the last-good commit;
  with no last-good image the message is `no status line within <n> s`, as
  it is today. A run whose build failed keeps its one `build` test and its
  message.

  Each case below is one test of its own, in the order given, in a
  `describe` block whose title names `spec 421 AC-1`:

  1. Given a soak run, a last-good image of commit `L` and a board that
     prints a line that is no status line, then `outcome` is `fail`, `board`
     equals the object above with `firmware_sha: L`, `tests` holds one test,
     `status-line`, failed, whose message is exactly the long message above
     with `20` and `L`, the fake flasher was not called, and the result has
     no schema errors (`schemaErrors` returns `null`).
  2. Given case 1 with no last-good image, then `board.firmware_sha` is
     `null`, the other board fields are `null`, and the message is exactly
     `no status line within 20 s`.
  3. Given a soak run, a last-good image of commit `L` and a status line
     whose `sha` is another commit `C`, then `outcome` is `pass` and
     `board.firmware_sha` is `C`.
  4. Given a run of kind `pr` whose build failed, a last-good image of
     commit `L` and a board that prints no status line, then `outcome` is
     `fail`, `board` equals the object above with `firmware_sha: L`, `tests`
     holds one test, `build`, failed, whose message contains the run's URL,
     and the fake flasher was not called.

- AC-2. **The scheduler counts that result against the release.** No source
  file of the scheduler changes; these tests pin its half, and they pass
  before and after the harness changes. They are in a `describe` block
  whose title names `spec 421 AC-2`. `R` is a beta release's `sha`, `H` and
  `P` are other commits (`H` written as 40 hexadecimal digits, which the
  schema asks of a result's `sha`), the release's `hil` entry is `{ kind: "main", sha:
  R, outcome: "pass", conclusion: "success", firmware_sha: R, resets: 0 }`
  at hour 0, and there are passing `soak` entries with `firmware_sha` `R`
  and `resets: 0` at hours 6 and 12.

  1. Given the result of AC-1 case 1 written as a literal (`outcome:
     "fail"`, `kind: "soak"`, `sha: H`, `board: { status: "ok",
     firmware_sha: R, uptime_s: null, resets: null, free_heap: null,
     free_psram: null }`, one failed `status-line` test), then it validates
     against the `hil-result` schema, and `takeResult` on a completed check
     run that carries it, with conclusion `failure`, appends an entry with
     `kind: "soak"`, `outcome: "fail"`, `firmware_sha: R` and `resets:
     null`.
  2. Given that entry at hour 18 beside the entries above, when the release
     is derived, then `soak` is `{ started_at: <hour 0>, results: 3,
     last_at: <hour 18>, resets: null, clean: false }`, and `soak_clean`
     evaluates false with `firmware.soak_hours` 12.
  3. Given, in place of case 2's entry, an entry of kind `pr` with `sha`
     `P`, `outcome: "fail"`, `conclusion: "failure"`, `firmware_sha` `R` and
     `resets: null` (the entry of a run whose build failed, AC-1 case 4),
     then `soak.resets` is `null` and `soak_clean` evaluates false. The test
     asserts nothing on `soak.clean` for this entry: it is `false` on `main`
     today and `true` once spec 420 is built, because that run does not
     judge the release's image, and the unknown count holds the release
     either way.

- AC-3. **The documents say it.** Spec 106 AC-15 carries the mark of this
  spec (written by this spec's pull request). In `firmware/README.md`, the
  bullet "On a schedule" of the section "The HIL workflow" gains, after its
  sentence, that a run which reads no status line within 20 seconds fails
  and names the last-good image's commit as `board.firmware_sha`, so that
  the failure counts against that build's soak and the scheduler does not
  promote it, naming spec 421. The bullet's present sentence is unchanged.

## 4. Interfaces and files

- `tools/hil/src/run.ts`: the function `soak` passes the last-good commit,
  or null when there is none, where it passes a literal null today, and
  builds the `status-line` message of AC-1. It reads the last-good image
  with the existing `readLastGood`. `boardFrom`, the flashing run and every
  exported signature are unchanged.
- `tools/hil/test/run.test.ts`: the four tests of AC-1. The fake rig
  already stores a last-good image on request, so the fakes need no change.
- `tools/scheduler/test/firmware.test.ts`: the three tests of AC-2, beside
  the tests of spec 255 AC-5, with entries written as literals.
- `firmware/README.md`: the sentence of AC-3.

The mark on spec 106 AC-15 is in this spec's own pull request, and the
implementation changes no spec.

The tests that pin what changes. The searches (tests naming spec 106 and
its AC-15 or AC-11, tests beside or importing the harness's run module,
tests that assert a null firmware_sha, and tests naming the status-line
message or the README's bullet) found no assertion the change makes false.
The harness's test "fails, board ok, other fields null, without a status
line in 20 s; never bricked" builds a rig with no last-good image, so its
null firmware_sha still holds, and it stays as it is beside the new tests;
"a failed build reads the board like a soak run and posts one failed test
naming the run" reads a status line and stays too. The fixture of the
`complete-failed` tests in the harness's CLI test, and the scheduler's
tests that give a soak result a null firmware_sha, are `absent` and
`bricked` results or results that read nothing, which AC-1 does not touch.
No test asserts the `status-line` message or the README's sentence.

Sensitive paths: everything under tools/hil/ and tools/scheduler/ is one.
The three backticked files above that lie under them are the only sensitive
files the implementation changes. Nothing under agents/ or .github/
changes, and no source file of the scheduler.

## 5. Design notes (agent's calls)

- **Why the last-good image is the one to name.** Every run that flashes
  the board ends in one of three ways: it stores its image as the last-good
  image (a passing `main` run of the `hil` check), it flashes the last-good
  image back and sees its banner, or it ends `bricked`. The restore command
  flashes the same image. So whenever the board's state is `ok` and a
  last-good image exists, that image is what the harness last put there,
  and it is what a soak run measures (spec 106 AC-12 step 6: "between runs
  the board runs `main`'s last passing image and soak runs measure that").
- **Why `board.firmware_sha`, and not a new field.** The scheduler makes a
  soak from `firmware_sha`, so naming the commit there needs no change to
  `derive`. A new field (an expected commit beside the board fields) would
  need the schema, whose top level refuses unknown properties, the
  `hil-read` entry and a second rule in `derive`, landed in two builds as
  spec 255 section 4 found. The field already means what the harness knows
  to be on the board, not only what a line reported: spec 106 AC-12 step 4
  names the commit under test for an image that printed nothing, and the
  flash-back paths fall back to the last-good commit. The test's message
  says where the commit came from, so a reader of the check is not misled.
- **Why the harness, and not the scheduler.** The scheduler could give an
  entry with no `firmware_sha` to the image the previous entry named. It
  cannot tell a read that saw nothing from a run that never read the board
  (a lock timeout, a harness failure, the `complete-failed` result): all
  are `fail` with null fields, and the entry holds no tests. Only the
  harness knows it opened the port and waited.
- **Why a run whose build failed too.** Spec 106 AC-11 gives it the soak
  run's read, in the same function, and what it sees is the same evidence.
  Its entry is of kind `pr` or `main` on another commit, so under spec 420
  its `outcome` is not read for `clean`; its `resets: null` makes
  `soak.resets` unknown (spec 255 AC-5), which is what spec 255 section 5
  asks of a read that sees nothing. Keeping `null` for this run would need
  a special case whose only effect is to lose a hang that the next flashing
  run erases.
- **What it costs.** One read with no status line holds the release at beta
  for good: `clean` is false and `resets` unknown from then on, also when
  the cause was the rig (a serial reader that returned nothing) and not the
  image. That is spec 070 AC-9's rule for every other failed soak result,
  and the way out is the same: the maintainer can promote the build with
  `firmware promote <tag>` (spec 070 AC-12), and the next build soaks
  afresh.
- **The limits.** An image flashed by hand, outside the harness, is not in
  the cache, so a hang of such an image is counted against the last-good
  build. A lost cache names nothing, as today. Both are rare on a rig only
  the harness flashes, and neither promotes a build that hung.
- **Why no ADR.** One fallback value in one function, easy to reverse, with
  no change to a schema, to the scheduler's rules or to the promotion
  criteria.

## 6. Verification

- **Tests** (`pnpm test`, so CI's required `test` check carries them): the
  four tests of AC-1 and the three of AC-2. Together they hold the issue's
  case from both sides: the harness writes the result (AC-1 case 1), and
  that result, as a literal, makes the release's soak unclean (AC-2 cases 1
  and 2).
- **The implement stage** runs the seven new tests once before it changes
  the harness's run module, and reports the output in the pull request's
  description: of AC-1's tests, cases 1 and 4 fail (each expects the
  last-good commit where `main` writes `null`) and cases 2 and 3 pass; all
  three of AC-2 pass, since no source file of the scheduler changes. The
  review reads that report as a claim; AC-1 and AC-2 rest on the tests.
- **The review**, by reading: of the files under tools/hil/ and
  tools/scheduler/, the list of changed files holds only the three named in
  section 4; no existing assertion in the two test files was removed or
  weakened, and the two harness tests section 4 quotes are unchanged; the
  function `soak` still calls no flasher and opens the port without a
  reset; `firmware/README.md` reads as AC-3 says; and spec 106 AC-15
  carries the mark on `main`.

## 7. Open decisions

None.
