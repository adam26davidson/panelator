# 255. A soaking build's reset count survives the reflash of other HIL runs

Status: written 2026-12-13 from the delivery-system design for issue #508 (a
finding from the review of PR #470). Amends
[070-test-board](../070-test-board/spec.md) AC-9 (how a release's
`soak.resets` is derived) and section 8 (what `resets` counts, and the
result's new `before`), and
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md)
AC-10 (the result's `before`), AC-12 (the read before the flash, and the
count carried across a flash-back), AC-13 (the restore command reads first)
and AC-15 (a soak run reports the carried count). Both specs are built
(issues #132 and #428 are closed), so the marks are plain and apply when this
spec is built. Also amends
[182-firmware-relay-client](../182-firmware-relay-client/spec.md) AC-17 (the
`net-config` command takes the board lock and reads first, AC-3), a plain
mark that applies when this spec is built. *(agent's call)* Amended
2026-12-14 in answer to the plan stage: the spec is built in two builds, in
order (section 4, "Two builds"): the schema and scheduler under issue #508,
then the harness as a correction issue of this spec (spec 200) that
build 1 records as a finding; and the harness's tests never touch the rig's real
cache (section 6). *(agent's call)*
Class: tooling. Domain: automation (sensitive paths `tools/hil/` and
`tools/scheduler/`, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": promotion from beta to stable is
automatic once the board's tests pass) and section 13 (the promotion
criteria are left to the builder); [spec 070](../070-test-board/spec.md)
AC-9, AC-10 criterion 3 (`soak_clean`) and section 8 (the HIL job
contract); [spec 106](../106-firmware-project-and-hil/spec.md) AC-4 (the
firmware's reset count), AC-10, AC-12, AC-13 and AC-15;
[spec 182](../182-firmware-relay-client/spec.md) AC-17 (every flashing run
writes a fresh image over the whole `nvs` partition);
[spec 191](../191-runtime-spike-measurement/spec.md) AC-5 and AC-6 (runs of
a check other than `hil` flash the board too, and flash the last-good image
back); [ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md)
(the harness is the firmware's own verification, meeting spec 070 section 8,
which it may tighten).

## 1. Goal

Spec 070 AC-10 promotes a beta firmware build to stable only when its soak
on the test board was clean: criterion 3, `soak_clean`, needs `soak.resets`
to be 0, the count of unexpected resets of the soaking image. Today that
count is erased by every other HIL run that flashes the board, so a build
that panicked during its soak can still be promoted:

- The firmware keeps the count in NVS and sets it to 0 whenever the image's
  commit differs from the stored one (spec 106 AC-4). Since spec 182 AC-17,
  every flashing run also writes a new image over the whole `nvs` partition,
  so the count is gone after any flash, whatever the commit.
- Between runs the board runs `main`'s last passing image, the last-good
  image, and that is what soaks. A `pr` run, a failing `main` run, and every
  run of another check (spec 191) flash their own image and then flash the
  last-good image back (spec 106 AC-12 step 6). The soaking image comes back
  with a count of 0.
- Spec 070 AC-9 takes `soak.resets` from the latest result only. A soak
  read that saw `resets: 2`, followed by a PR's HIL run, leaves every later
  result at 0, and `soak_clean` holds at `soak_hours`. A reset between two
  soak reads (six hours apart) that a PR run then erases is never seen by
  any result.

This spec makes the count survive the reflash, in two places:

1. **The harness carries the count** (`tools/hil/`). Just before anything
   it does writes the board's flash, the harness reads the board's status
   line, as a soak run does, and adds the count it shows to a count it
   keeps in its cache for the last-good image. Every count it then reports
   for that image is the carried count plus the board's own, so `resets`
   in a result means the unexpected resets since the image became the
   board's last-good image, across every flash-back between. A run that
   reads the board before flashing also reports that read in its result,
   as `before`.
2. **The scheduler takes the largest count** (`tools/scheduler/`).
   `soak.resets` becomes the largest count read for the release's image
   over its soak, `before` reads included, and is unknown (null) when any
   of them is unknown. So a count that does reach a result is never
   replaced by a smaller one, even when the harness's cache is lost.

The criteria of spec 070 AC-10 and what `soak_clean` asks are unchanged;
only the count they read is made right.

The two parts land in two builds, the scheduler's first (section 4, "Two
builds"), because the scheduler that reads a HIL result is `main`'s and
checks it against `main`'s schema, while the harness that writes it is the
PR's.

## 2. Out of scope

- **The firmware.** Spec 106 AC-4's rule and the status line's text are
  unchanged: the firmware's count still restarts at each flash. The fix is
  the harness's, because the flash itself erases the NVS partition where the
  firmware keeps it (section 5).
- **The other parts of the soak.** `soak.results`, `soak.last_at` and
  `soak.clean` are derived as spec 070 AC-9 says today. Two flaws of theirs
  noticed while writing this spec are reported as findings, not fixed here:
  a `pr` run whose own tests fail is counted against the soaking release
  (its flash-back gives it the release's `firmware_sha`), and a soak run
  that reads no status line has `firmware_sha: null`, so it counts against
  no release.
- **The promotion criteria** (spec 070 AC-10), the board's states (AC-4 to
  AC-7), the gate (AC-1 to AC-3), the workflow file
  (`.github/workflows/hil.yml`, unchanged) and the check names.
- **Fleet evidence**, as in spec 070 section 2.

## 3. Acceptance criteria

Definitions. *The cache*, *the harness* and *a flashing run* are spec 106's
(a run of kind `pr` or `main`, of any check name). *The last-good image* is
`<cache>/last-good/` (spec 106 AC-12 step 6). *A status line* is spec 106
AC-4's; its `resets` is *the board's count*. *The carried count* is the file
`<cache>/soak-count.json`. Harness criteria are tested in vitest with spec
106's fakes (fake flasher, fake serial source, fake clock); scheduler
criteria with the fakes of spec 070 section 3.

**The harness** (`tools/hil/`)

- AC-1. **The carried count, and what a reported count means.** The
  carried count is one JSON object `{ sha, carried, seen, open }`: `sha` the
  commit of the image it counts for, `carried` an integer (-1 meaning
  unknown, otherwise at least 0), `seen` the board's count at the last
  status line the harness read for this image (an integer at least 0), `open` a boolean, true while the board
  runs that image as the harness last flashed it. It is read and written
  only while the board lock of spec 106 AC-9 is held, and written to a new
  file then renamed over the old. Given a status line is reported in a
  result (in `board`, or in `before` of AC-3), whatever the run's kind,
  then its `resets` is the *reported count*: given the carried count exists,
  is `open`, and its `sha` equals the line's `sha`, then the reported count
  is -1 when `carried` or the board's count is negative, or when the board's
  count is below `seen` (a count only falls when a flash erased it, so a flash
  the harness did not account for happened; `carried` is then set to -1
  too), and otherwise `carried` plus the board's count, and `seen` becomes
  the board's count; in every other case it is the board's
  count unchanged. Given the file exists and is not such an object, then it
  is treated as `{ sha: null, carried: -1, seen: 0, open: false }` until AC-2 or
  AC-3 replaces it, and every line of an image the harness flashes back is
  reported -1 until then (AC-3). Given the file does not exist, then no
  count is adjusted and AC-3 creates it.
- AC-2. **The count is opened when the harness puts the last-good image on
  the board.** Given the harness has flashed an image and seen its banner,
  in one of these cases, then the carried count is written as follows:
  - a `main` run of the `hil` check that passed, whose image is stored as
    the last-good image (spec 106 AC-12 step 6): `{ sha: <its commit>,
    carried: 0, seen: 0, open: true }`, whatever was there;
  - a flash-back of the last-good image (spec 106 AC-12 step 6, as amended
    by specs 128 and 191), a restore inside a run (AC-12 step 4) or the
    restore command (spec 106 AC-13): given the carried count's `sha`
    equals the last-good image's commit, then `open` is set true, `seen` set to 0 and
    `carried` kept; otherwise (the file missing, invalid, or for another
    commit) `{ sha: <last-good commit>, carried: 0, seen: 0, open: true }`, except
    that an invalid file gives `carried: -1`.

  The `main` run's own status lines are read before this write, so its
  `board.resets` is the board's count, which is 0 on a freshly flashed
  image.
- AC-3. **The read before the flash closes the count, and is reported.**
  Given a flashing run whose port was found (spec 106 AC-12 step 1), then
  before download mode is entered (step 2) the harness opens the port
  without asserting the lines that reset the board, as a soak run does
  (spec 106 AC-15), and reads until a status line arrives or the soak
  timeout passes (`timeouts_s.soak`, 20 s). This is *the before read*. Then,
  given the carried count is `open`, the harness works out what the count
  becomes:
  - given a status line whose `sha` equals the carried count's `sha`, then
    `carried` becomes the reported count of AC-1 for that line;
  - given no status line, or one of another commit, then `carried` becomes
    -1 (the image's count since its last flash can no longer be read);

  and it writes that, with `open` false, only when a write to the board's
  flash begins; until then the file is as it was. Given the run flashes
  nothing (the chip query fails, the run is `bricked`, or the harness
  throws before the write), then the carried count is left as it found it,
  except for the `seen` update of AC-1. Given the carried count is not
  `open`, missing or invalid, then the before read changes nothing in it.
  The run's result carries `before: { firmware_sha, resets }`: the line's
  `sha` and its reported count (computed before the file is changed), or
  both `null` when no status line arrived. A run whose port was not found,
  a soak run and a build-failed run (spec 106 AC-11) carry no `before`.
  Given the restore command (spec 106 AC-13) finds the port, then it takes
  the board lock as a run does, performs the before read with the same
  effect on the carried count (it reports nothing), and only then flashes;
  given it cannot take the lock within `timeouts_s.lock`, it exits 1 with
  one line saying so and flashes nothing. Given the `net-config` command
  (which writes only the `nvs` partition, erasing the board's count but
  keeping its image) finds the port and a carried count exists in its
  cache, then it takes the lock the same way and performs the before read
  first, except that a matching line leaves `open` true with `seen` 0 (the same image
  runs on, its own count restarting at 0); no line, or another commit's,
  sets `carried` to -1 and `open` false as above, written when its write
  begins.
  Writes the harness makes in the middle of a run, after its before read
  (spec 235 AC-19), are on the image under test and need none.
- AC-4. **The result's `before`, and runs of an older harness.** `schemas/scheduler/hil-result.json`
  gains the optional property `before`: an object with exactly
  `firmware_sha` (string or null) and `resets` (integer or null), both
  required, `additionalProperties: false` (build 1, section 4). A result
  without it stays valid, so a result posted by an older harness (a PR
  branched before build 2 merged) is read as today. Given build 2's harness
  runs in a flashing run, then it publishes `before` in every result AC-3
  gives one, with no switch, flag or constant that withholds it. The board
  job runs the harness of the commit
  under test (`hil.yml` checks out the PR's head), so such a run flashes and
  flashes the last-good image back without reading or closing the carried
  count, which stays `open`. The next run of the new harness detects it when
  it can: the board's count it reads is below `seen` (AC-1), and the count is
  then -1, which holds the build at beta. It cannot when that count is not
  below `seen` (for example `seen` is 0), and the resets between the
  previous read and the old run's flash are then lost. This is a bounded
  transitional gap, limited to PRs branched before build 2 merged,
  which no change in the new harness can close; the scheduler's largest
  count (AC-5) still keeps every count that reached a result. `output.text` of the check run carries it as
  part of the JSON (spec 106 AC-10); `output.summary` is unchanged.

**The scheduler** (`tools/scheduler/`)

- AC-5. **A soak's count is the largest one read for its image.** The
  `hil-read` entry of spec 070 AC-9 (`schemas/scheduler/firmware-release.json`
  `$defs/hil-read`) gains `before_sha` and `before_resets`, taken from the
  result's `before` (both `null` when the result has none or is invalid).
  Both are optional in the schema, so entries written before this spec stay
  valid and are read as having `null` for both; every entry written after it
  has both. For a beta release whose `hil` concluded `success`, the step of
  spec 070 AC-9 derives `soak.resets` from the entries completed after
  `soak.started_at` (any kind) as follows: the counts read for the release's
  image are each such entry's `resets` when its `firmware_sha` is the
  release's `sha`, and its `before_resets` when its `before_sha` is the
  release's `sha`; `soak.resets` is `null` when any of these counts is
  `null` or negative, `0` when there are none, and otherwise the largest.
  `soak.started_at`, `soak.results`, `soak.last_at` and `soak.clean` are
  derived exactly as spec 070 AC-9 says (from the entries whose
  `firmware_sha` is the release's `sha`). `soak_clean` (spec 070 AC-10
  criterion 3) keeps its text: `soak.clean` is true and `soak.resets` is 0.
  Given an earlier tick derived a release's `soak` (it is derived again at
  every read step, spec 070 AC-9), then the new rule applies to it from the
  first tick after this spec is deployed, with no migration.
- AC-6. **The issue's scenario, both ways.** Given a beta release R whose
  `main` HIL result succeeded at hour 0, with `firmware.soak_hours` 12, then:
  1. Given a soak result at hour 6 with `firmware_sha` R and `resets: 2`, a
     `pr` result at hour 7 with `firmware_sha` R, `resets: 0` and no
     `before`, and soak results at hours 12 and 18 with `resets: 0`, then
     `soak.resets` is 2, `soak_clean` is false and R is not promoted.
  2. Given every soak and `pr` result with `firmware_sha` R and `resets: 0`,
     and one `pr` result at hour 7 with `before: { firmware_sha: R,
     resets: 1 }`, then `soak.resets` is 1 and R is not promoted.
  3. Given the results of case 2 with `before.resets: 0`, then R is
     promoted at the first tick after hour 12 (the other criteria hold).
  4. Given a result with `firmware_sha` R and `resets: -1`, or with
     `before: { firmware_sha: R, resets: null }`, then `soak.resets` is
     `null` and R is not promoted.

  And on the harness side, with the fake board: given the last-good image L
  was stored by a passing `main` run, a soak read whose status line shows
  `resets=1`, then a `pr` run whose before read shows `resets=1` and whose
  flash-back of L shows `resets=0`, then a soak read showing `resets=0`,
  then the soak results report 1, the `pr` result reports `before: {
  firmware_sha: L, resets: 1 }` and `board.resets` 1, and the later soak
  result reports 1. A second `pr` run whose before read shows `resets=2`
  makes every later report of L 3. A `main` run of a new commit that passes
  makes the next soak report of the new image 0.

**The record**

- AC-7. **The contract and the documents say it.** Spec 070 section 8 is
  read as amended by this spec: `resets` counts the unexpected resets since
  the image became the board's last-good image, across the harness's
  flash-backs, -1 when not known, and a result may carry `before`.
  `firmware/README.md` says, where it describes the HIL workflow, that the
  harness reads the board before each flash, keeps the carried count in
  `<cache>/soak-count.json`, and that the restore command takes the board
  lock and reads first; `tools/README.md`'s entry for the harness says the
  same of the restore command. Deleting `soak-count.json` by hand is safe:
  the count restarts at the next flash-back, and the scheduler keeps the
  largest count it has already read (AC-5).
- AC-8. **Two builds, the scheduler's first.** *(agent's call)* Given the
  build of issue #508 (build 1), then its PR carries exactly the
  criteria and files that section 4 lists under build 1, and changes
  nothing under `tools/hil/`, `firmware/` or another path that triggers
  `.github/workflows/hil.yml`, so the board job does not run on it and its
  merge restarts the scheduler on the new schema (the scheduler restarts
  after a merge that changes `tools/scheduler/`). Given build 1's run, then it records one
  finding (process-spec 4.2) that the filer files with `corrects:
  specs/255-soak-reset-count-survives-reflash/spec.md` (spec 200 AC-4),
  naming build 2's criteria and files as section 4 lists them and asking
  the filer to file build 2 with `blocked_by: [508]` (spec 066), so that
  its chain does not start before build 1 has merged and #508 is closed.
  The correction rule's condition that the corrected spec be built (its
  building issue closed) is then met when the block lifts: the filer sets
  `corrects` together with the block, and the spec stage returns the
  `correction` verdict (spec 200 AC-3) once the block has lifted. Build 2's PR
  carries the criteria and files that section 4 lists under build 2; its
  own `hil` check then posts results with `before`, and `main`'s scheduler
  validates them against a schema that has it. Neither build adds a
  switch that stages the other's behaviour.
- AC-9. **The harness's tests never use the rig's cache** (build 2).
  *(agent's call)* Given the suite runs on the rig's host, where the default
  cache `~/.cache/panelator-hil` holds the real board lock, last-good image
  and carried count and the default network file
  `~/.config/panelator-hil/rig-net.json` the rig's real one, then every
  harness test that runs `runHil`, the restore command or the `net-config`
  command, or reads or writes the carried count or the board lock, passes a
  cache directory made for it under the system temporary directory
  (`PANELATOR_HIL_CACHE` in the env it passes, or the cache option it
  passes) and, for `net-config`, a network file there
  (`PANELATOR_HIL_NET`). Given the process's own environment
  (`process.env.VITEST`, which vitest sets in every test worker) has
  `VITEST` set and the env passed to the cache's resolver
  (`tools/hil/src/last-good.ts`) or the network file's resolver
  (`tools/hil/src/net-config.ts`) has its variable unset, then the resolver
  throws, naming the variable to set, instead of returning the home default;
  given the variable is set, it returns it, and outside vitest the defaults
  are unchanged. The guard reads `process.env`, not the passed env, because
  tests pass hand-made env objects. The expectation in
  `tools/hil/test/pure.test.ts` that `cacheDir({})` returns the home default
  changes to the throw (and the home default is checked with `VITEST` unset
  for the test), and so does the expectation in
  `tools/hil/test/network.test.ts` that `netFilePath({ HOME: "/home/u" })`
  returns the home default (line 201). The guard lives in the harness, not in a test setup file,
  because the root `vitest.config.ts` runs every package's tests and a
  per-package config is not loaded.

## 4. Interfaces and files

### Two builds *(agent's call)*

`main`'s scheduler reads every `hil` check run, a PR's own included, with
`parseHil` (`tools/scheduler/src/firmware/hil.ts`), which validates it
against `schemas/scheduler/hil-result.json` as `main` has it; the board job
runs the PR's harness. A single PR whose harness publishes `before` would
therefore fail its own required `hil` check (the top level of the schema on
`main` is `additionalProperties: false`), as the first attempt, PR #1112,
did. So the work lands in two builds, in this order:

- **Build 1, issue #508: the schema and the scheduler.** The schema half of
  AC-4 (the optional `before` in `schemas/scheduler/hil-result.json`), AC-5
  (with `before_sha` and `before_resets` in
  `schemas/scheduler/firmware-release.json` `$defs/hil-read`), the four
  scheduler cases of AC-6, and AC-8. Files: the two schema files, and those
  listed below under "Scheduler". Until build 2 lands, results carry no
  `before`, so every entry has `null` for both new fields, and
  `soak.resets` is the largest `board.resets` read for the image, which
  already closes the issue's first case (AC-6 case 1).
- **Build 2, a correction issue of this spec: the harness.** AC-1,
  AC-2, AC-3, the harness half of AC-4 (the harness publishes `before`, and
  runs of an older harness), the harness half of AC-6, AC-7 and AC-9. Files: those listed below under "Harness"
  and "Documents". It takes the correction track (spec 200) on this spec: once issue #508 is closed this spec is built, every change
  build 2 needs is code, tests or documents that make `main` do what this
  spec's criteria already ask, and this section names every sensitive
  path it changes.

A plan of either build is scoped to that build's criteria and files; a
file of the other build is outside its scope.

Harness (`tools/hil/`, sensitive path):

- `tools/hil/src/soak-count.ts` (new): read, write (to a new file, then
  renamed), the reported count of AC-1, open (AC-2) and close (AC-3), as
  pure functions over the file's object plus the two file operations.
- `tools/hil/src/run.ts`: the before read in a flashing run before
  download mode, `before` in the result, the reported count on every
  status line put in `board` (flashing, soak and build-failed runs), the
  open after storing the last-good image and after every flash-back or
  in-run restore.
- `tools/hil/src/restore.ts` and `tools/hil/src/cli.ts`: the restore
  command takes the board lock (`tools/hil/src/lock.ts`'s `acquireLock`)
  and does the before read before it flashes, and opens the count after
  the banner; the `net-config` command takes the lock and does its before
  read when a carried count exists (AC-3).
- `tools/hil/src/net-config.ts`: the `net-config` command's lock and
  before read, where `cli.ts` does not hold them.
- `tools/hil/src/serial.ts`: only if the before read needs a way to open
  the port without asserting the reset lines that the soak run's reader
  does not already give.
- `tools/hil/src/result.ts`: the result type gains `before?: {
  firmware_sha: string | null; resets: number | null }`.
- Tests in `tools/hil/test/` (sensitive path): `tools/hil/test/run.test.ts`
  (AC-1 to AC-3 and the harness half of AC-6),
  `tools/hil/test/cli.test.ts` (the restore and `net-config` commands' lock
  and before read), `tools/hil/test/pure.test.ts` (the pure functions of
  `soak-count.ts`), `tools/hil/test/network.test.ts` (the home-default
  expectation of AC-9), and `tools/hil/test/fakes.ts` if the fakes need a
  scripted status line before the flash.
- `tools/hil/src/last-good.ts` (the cache's resolver) and
  `tools/hil/src/net-config.ts` (the network file's resolver): the guard
  of AC-9, refusing the home defaults under the test runner.

Scheduler (`tools/scheduler/`, sensitive path):

- `tools/scheduler/src/firmware/hil.ts`: the result type's `before`, and
  `before_sha` and `before_resets` in the `hil-read` entry `takeResult`
  writes.
- `tools/scheduler/src/firmware/releases.ts`: `derive` computes
  `soak.resets` as AC-5 says; the `HilRead` type gains the two optional
  fields.
- Tests: `tools/scheduler/test/firmware.test.ts` (AC-5, the scheduler half
  of AC-6) and, if the end-to-end promotion path needs a case,
  `tools/scheduler/test/e2e-firmware.test.ts`.

Schemas (not sensitive):

- `schemas/scheduler/hil-result.json`: the optional `before` (AC-4).
- `schemas/scheduler/firmware-release.json`: `$defs/hil-read` gains the
  optional `before_sha` (string or null) and `before_resets` (integer or
  null).

Documents: `firmware/README.md`, `tools/README.md` (AC-7).

Not changed: `.github/workflows/hil.yml`, the firmware under `firmware/`
other than its README, `agents/`, `tools/scheduler/src/firmware/promote.ts`
(criterion 3 already reads `soak.resets === 0`).

## 5. Design notes (agent's calls)

- **Why the harness, not the firmware.** The issue offers two ways to make
  the count survive: the firmware does not zero it for an image flashed
  back, or the harness reads it before flashing. The first cannot work on
  this rig: spec 182 AC-17 has every flashing run write an image the size of
  the `nvs` partition, so the firmware's `diag` namespace is erased by the
  flash whatever rule the firmware follows. A count that survives the flash
  has to live off the board, and the harness, which holds the board lock
  around every flash, is the one place that sees every flash.
- **Why a carried count and not only `before`.** Runs of a check other than
  `hil` (spec 191) also flash the board and flash the last-good image back,
  and the scheduler reads only the `hil` check. Their before read would
  reach no one if it lived only in their result. The carried count brings
  it into every later report of the image, whatever check posts it.
- **Why `before` as well.** When a passing `main` run stores a new
  last-good image, the old image leaves the board and nothing reports it
  again, but its release may still be promotable (the new commit's release
  may not be published yet, so spec 070 AC-10 criterion 5 still holds). The
  run's `before` reports the old image's final count, and AC-5 counts it.
- **Why the largest, not the latest.** With the carried count, a later
  report of the same image is never smaller unless the cache was lost.
  Taking the largest makes a lost cache harmless to promotion, and makes
  any count that ever reached the scheduler stick.
- **Unknown is not clean.** A before read with no status line, or a status
  line of an image the harness did not put there, means the count since the
  last flash cannot be known, so the image's count becomes -1 and the
  scheduler's `soak.resets` null, which fails `soak_clean`. This holds the
  build at beta, as a soak run that reads no status line is meant to (spec
  070 AC-9: any result other than `pass` makes the soak unclean); the
  maintainer can still promote it with `firmware promote <tag>` (spec 070
  AC-12), and the next build soaks afresh.
- **Why two builds, and not a switch or a split.** A switch in the harness
  that withholds `before` until a later PR flips it (PR #1112's
  `PUBLISH_BEFORE`) leaves AC-3's `before` unpublished and AC-5's `before`
  reads dead, and nothing tracks the flip. A split of this spec into a
  sub-design with two child specs would tear one text, which specs 070, 106
  and 182 already point to by criterion, into two. Two builds of one spec,
  the second a correction issue of it (spec 200) filed from a finding of
  build 1, keep the text whole, let the filer file the second build once
  this spec is built, and need nothing staged: build 1 alone is valid on
  `main` (results without `before` are read as today), and build 2 lands on
  a scheduler that already accepts what it publishes.
- **The cost.** A flashing run waits for one status line before it flashes,
  at most 20 seconds and about 5 on a healthy board (spec 106 AC-4 prints
  one every 5 seconds).

## 6. Verification

`pnpm test` from the repository root passes, in each build, with that
build's items below (build 1: the scheduler and schema items; build 2: the
`tools/hil/test/` items and AC-9).

- **The harness's tests never use the rig's cache** (AC-9): every harness
  test passes its own temporary cache, and `tools/hil/test/pure.test.ts`
  checks that both resolvers throw under vitest with the variable unset
  (the passed env having no `VITEST`), and return the variable when set.
- `tools/hil/test/`: the carried count's pure rules (AC-1 to AC-3: open on
  a new last-good image, open again on a flash-back of the same image,
  close with a matching line, with no line, with another commit's line, an
  invalid file, a missing file, -1 propagating); a flashing run's before
  read happens after the port is found and before the first chip query,
  under the lock, and its `before` is in the result; a soak run and a
  build-failed run carry no `before` and report the carried count; the
  restore command takes the lock, reads, then flashes; the harness half of
  AC-6 end to end with the fake board.
- `tools/scheduler/test/firmware.test.ts`: the four cases of AC-6, an
  entry without `before_sha` or `before_resets` read as null for both, and
  a `hil-result` without `before` validating.
- The schema files validate the new fields (the existing schema tests read
  them).

On the rig, build 2's own `hil` check is the first run whose result
carries `before` with the last-good image's commit, and it passes `main`'s
scheduler because build 1 merged first. Build 1's PR description says the
board job does not run on it (AC-8); build 2's says its own `hil` check is the rig run that shows `before`
with the last-good image's commit.

## 7. Open decisions

None.
