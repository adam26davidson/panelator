# 291. The deployed `firmware.paths` is the HIL workflow's path filter, so every PR that runs on the board has its HIL result required and read

Status: written 2026-12-18 from the delivery-system design for issue #624;
specs derived from that design need no maintainer approval (design section
11). Amends [070-test-board](../070-test-board/spec.md) AC-1 (the `firmware`
block of `agents/scheduler.yaml` no longer carries the default `paths`),
marked in this spec's PR (spec 039). Spec 070 is built (its building issue
#132 is closed), so the mark is plain and this spec's build carries it out.
Class: bug. Domain: automation (sensitive paths agents/ and tools/scheduler/,
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware is tested on a real test
board, and a bricked board pauses firmware work until the maintainer confirms
it is back) and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design); [process-spec](../../docs/process-spec.md)
section 3 (verify: HIL when firmware changes);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md) (the
board gate is the scheduler's, the HIL workflow the firmware's own);
[070-test-board](../070-test-board/spec.md) AC-1 (the `firmware` block and
its defaults), AC-2 (the HIL check is required and read for a firmware PR
only), AC-3 (a firmware PR whose head has no HIL workflow), AC-4 (every HIL
result read is applied to the board), AC-5 (the board block and the
shortlist's skip) and section 8 ("Triggers": the workflow's `pull_request`
and `push` triggers are "both filtered to `firmware.paths`");
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md) AC-8
(the workflow's triggers, with `tools/hil/**` and the workflow's own file);
[182-firmware-relay-client](../182-firmware-relay-client/spec.md) AC-18 (the
triggers gain `backend/crates/relay/**` and `backend/Cargo.lock`).

## 1. Goal

Spec 070 section 8 says the HIL workflow's `pull_request` and `push`
triggers are filtered to `firmware.paths`: the PRs the workflow flashes the
board for are the PRs whose HIL check the scheduler requires and reads. On
`main` the two lists differ. `.github/workflows/hil.yml` filters both
triggers to five globs:

```
firmware/**
tools/hil/**
.github/workflows/hil.yml
backend/crates/relay/**
backend/Cargo.lock
```

Spec 106 added the second and third with the workflow, and spec 182 the last
two with the relay stub the board connects to. `agents/scheduler.yaml` still
carries spec 070's default, `paths: ["firmware/**"]`.

So a PR that changes the serial harness, the workflow, the relay crate or
the backend's lock file, and nothing under `firmware/`, is flashed onto the
board and tested there, but is not a firmware PR. By spec 070 AC-2 its HIL
check is neither required nor read:

- It merges with a failed `hil` check. The failure then appears on `main`,
  where every later firmware PR meets it at the gate as a failure that is
  not its own.
- A `bricked` or `absent` result on its head is not applied to `board.json`
  (spec 070 AC-4 applies a result when it is read). The maintainer is not
  told, and the board is not held, until a later run on `main` or a soak run
  reports the board.
- It is not held while the board is bricked or absent, so it can merge
  without the board having tested it at all.

This is not rare: of the 37 commits on `main` since 2026-11-23 that touch
one of the five globs, 21 touch nothing under `firmware/`.

After this spec the deployed `firmware.paths` holds the same five globs as
the workflow's filter, and a test in the required suite fails when the two
lists differ, in either direction. Both directions matter. A glob only in
the workflow is the flaw above. A glob only in `firmware.paths` makes the
gate wait for a check that no workflow run will post, until spec 006
AC-17's six-hour rule reports it to the maintainer.

No scheduler code changes. The board gate, the board block and the
shortlist's skip already work on whatever globs the configuration gives
them; section 3 states what they then do for a PR that changes only the
harness, and tests pin it.

## 2. Out of scope

- The workflow's triggers. Which changes are worth a run on the board is
  specs 106 and 182's choice and is not changed: `.github/workflows/hil.yml`
  is not edited. A later spec that adds or removes a trigger path changes
  both lists in one PR, which AC-2's test enforces.
- The configuration's default. `paths` still defaults to `["firmware/**"]`
  when a `firmware` block leaves it out (spec 070 AC-1), and
  `tools/scheduler/src/config.ts` is not changed. Only the deployed block
  changes; AC-2's test reads the deployed block through the loader, so a
  block that leaves `paths` out fails it.
- A check at run time. The scheduler does not compare the lists when it
  starts or at a tick. The test runs in the required `test` check of every
  PR that changes either file (a diff under `.github/` runs the whole suite,
  and a diff under `agents/` runs the scheduler's tests), so `main` cannot
  come to hold lists that differ.
- The matcher, the gate, the board's state, the block, the resume and the
  skip (spec 070 AC-2 to AC-6, `tools/scheduler/src/firmware/` and
  `tools/scheduler/src/shortlist/select.ts`): unchanged. In particular the
  skip still reads a spec's interfaces section as spec 070 AC-5 says, so a
  spec that lists only a directory above a firmware path (`backend/` whole,
  say) is not skipped while the board is held; its PR is held at verify if
  it does change a firmware path, as today.
- A PR that removes or renames `.github/workflows/hil.yml`. After this spec
  it is a firmware PR whose head has no HIL workflow, so it blocks as spec
  070 AC-3 says and waits for `main` to change that path. Before this spec
  it merged, and every later firmware PR blocked instead. Retiring or
  renaming the board's workflow also needs `firmware.hil_workflow` changed,
  which the scheduler reads at service start, so no chain can carry it
  unattended; it stays a merge for the maintainer.
- A HIL result on a PR that no chain holds (a manual PR), and a result
  posted while a chain is not at verify. They are read when a chain's verify
  reads them or when the commit reaches `main`, as today.
- The sensitive-path list, the security review criteria and what routes a
  sensitive diff to the security review. agents/ and tools/scheduler/ are
  sensitive, so the security review runs on the implementation PR.

## 3. Acceptance criteria

*The workflow's filter* is the `paths` list of a trigger of the file
`.github/workflows/<firmware.hil_workflow>` (on `main`,
`.github/workflows/hil.yml`). *The deployed block* is the `firmware` block
of `agents/scheduler.yaml` as `loadConfig(defaultConfigPath)` returns it
(`tools/scheduler/src/config.ts`). *A harness-only PR* is a PR whose changed
files match one of the deployed `firmware.paths` and none of which lies
under `firmware/`. Firmware PR, the HIL check, a HIL result and the board
are as spec 070 section 3 defines them.

- AC-1. Amended by [394-hil-triggers-follow-image-and-stub-sources](../394-hil-triggers-follow-image-and-stub-sources/spec.md) AC-2: the list holds sixteen globs, the five and eleven that name the other sources of the image and of the relay stub. **The deployed block lists the workflow's filter** (amending spec
  070 AC-1, which had the block carry its defaults). `agents/scheduler.yaml`'s
  `firmware.paths` is `["firmware/**", "tools/hil/**",
  ".github/workflows/hil.yml", "backend/crates/relay/**",
  "backend/Cargo.lock"]`, in the workflow's order. The block's other keys
  keep their values. A comment beside the key says that the list is the
  workflow's path filter and that a test keeps the two equal.
- AC-2. **A test keeps the two lists equal.** Given the repository at any
  commit, when the scheduler's tests run, then one test reads the deployed
  block and the workflow file the block's `hil_workflow` names, and asserts
  that the workflow's `on.pull_request.paths` and `on.push.paths` each hold
  exactly the globs of the deployed `firmware.paths`, compared as sets (the
  order is not part of the contract). Given a glob in one list and not in
  the other, then the test fails and its message names the glob and the
  list that lacks it. Given the deployed block has no `paths` key, then the
  loader's default is what is compared, and the test fails while the
  workflow filters on more than `firmware/**`. Given the workflow file has
  no `pull_request` or no `push` trigger, or one of them has no `paths`,
  then the test fails. The comparison is a function the test calls with the
  two files' parsed content, so the failing cases are tested with made-up
  lists and the passing case with the files on disk.
- AC-3. Amended by [394-hil-triggers-follow-image-and-stub-sources](../394-hil-triggers-follow-image-and-stub-sources/spec.md) AC-3: sixteen globs each make a firmware PR, and `backend/Cargo.toml` is one of them. **Each of the five globs makes a firmware PR.** Given the deployed
  `firmware.paths`, then `isFirmwarePr` holds for a file list holding only
  one of `firmware/main/app_main.c`, `tools/hil/src/run.ts`,
  `.github/workflows/hil.yml`, `backend/crates/relay/src/lib.rs` or
  `backend/Cargo.lock`, and does not hold for a list holding only
  `tools/scheduler/src/config.ts`, `.github/workflows/ci.yml`,
  `backend/Cargo.toml`, `backend/crates/api/src/lib.rs` and
  `agents/scheduler.yaml`. The paths are literals of the test; none need
  exist.
- AC-4. **A harness-only PR's HIL check is required and read.** Given
  firmware on with the deployed `firmware.paths`, and a chain at verify
  with a harness-only PR that changes `tools/hil/src/run.ts` and whose head
  has the HIL workflow (the test's PR may add the workflow file itself, as
  the driver's firmware tests do), then spec 070 AC-2 applies as to any
  firmware PR: with no HIL
  check on the head, verify waits; with a check concluded `failure` whose
  result is `fail`, the fix stage runs with the failed tests' lines; with a
  result `pass`, the chain goes on to review. Given the result is `bricked`,
  then `board.json` becomes `bricked` (spec 070 AC-4) and the chain blocks
  with the `board` condition (spec 070 AC-5); the board's message follows
  from the change of `board.json` as spec 070 AC-7 and spec 285 say, with
  nothing added here. A test in the driver's firmware tests asserts the
  wait, the fix on `fail` and the brick, with the deployed list read from
  the configuration, not written out again.
- AC-5. Amended by [394-hil-triggers-follow-image-and-stub-sources](../394-hil-triggers-follow-image-and-stub-sources/spec.md) AC-4: the skip also covers a spec that names an added source, `backend/Cargo.toml` among them. **While the board is held, work on the harness, the workflow, the
  relay crate and the lock file waits as firmware work does.** Given
  `board.json` is `bricked` or `absent` and the deployed `firmware.paths`,
  then spec 070 AC-5's skip covers an issue with an open harness-only PR,
  and an issue whose spec on `origin/main` names in its interfaces section
  `tools/hil/src/run.ts`, `tools/hil/` whole, `.github/workflows/hil.yml`,
  `backend/crates/relay/src/lib.rs` or `backend/Cargo.lock`; and it does not
  cover one whose spec names only `tools/scheduler/src/config.ts`,
  `.github/workflows/ci.yml`, `backend/Cargo.toml` or
  `backend/crates/api/src/lib.rs`. A harness-only PR that reaches verify
  while the board is held blocks with the `board` condition and resumes as
  spec 070 AC-6 says. The issue comes back at its rank when the board is
  `ok` or `unknown`. A test asserts `specNamesFirmware` for each of the
  nine paths with the deployed list. Section 4 says why harness work is
  held and how a harness defect that wrongly reports the board gone is
  still fixed.
- AC-6. Amended by [394-hil-triggers-follow-image-and-stub-sources](../394-hil-triggers-follow-image-and-stub-sources/spec.md) AC-5: the paragraph gives the sixteen globs and the rule for what the list names, and `firmware/README.md` says the same. **The documents say what the list is.** `tools/README.md`'s
  paragraph on the `firmware` block keeps the default and gains: the
  deployed value, that it equals the path filter of `hil.yml`'s
  `pull_request` and `push` triggers, that the test of AC-2 fails when they
  differ, and that a PR which changes only the harness, the workflow, the
  relay crate or `backend/Cargo.lock` is therefore held to its HIL result
  and waits while the board is bricked or absent.

## 4. Design notes (agent's calls)

- **One list, equal to the workflow's filter, not a chosen subset.** The
  workflow flashes the board for a path because a change there can change
  what the board's tests report: the harness judges the outcome, the
  workflow builds and runs it, and the relay stub built from the relay crate
  and the lock file is the peer the board connects to (spec 182 AC-18: "so a
  change to the stub is tested with the board that uses it"). A result worth
  a run on the board is worth reading. Any path left out of `firmware.paths`
  keeps the flaw for that path: a red `hil` check that merges and then fails
  on `main`, where each later firmware PR's fix stage is handed a failure it
  did not cause. The issue names three globs because it was filed against
  the list as spec 106 left it; the same reasoning covers the two spec 182
  added. It is also what spec 070 section 8 already says of the triggers, so
  this spec changes the deployed value, not the contract.
- **What it costs.** A PR that changes the relay crate or
  `backend/Cargo.lock` now waits at verify for the board's run, which the
  workflow starts for it already, and is held while the board is bricked or
  absent. That is the pause of design section 5 applied to the work whose
  verification is a run on the board. If the wait proves too costly for
  backend work, the remedy is to narrow the workflow's trigger (the lock
  file is the widest of the five), in one reviewed PR that changes both
  lists; reading fewer results than the workflow produces is not.
- **Harness work is held with the board, not exempted** (the issue asks
  what the skip does to harness-only issues). A harness-only PR cannot be
  verified without the board: its HIL run flashes the same board and, on a
  board that is bricked or unplugged, reports `bricked` or `absent` again.
  Letting it through while the board is held would be the flaw this spec
  removes. Starting it and blocking at verify is harmless but spends a
  chain on work that cannot merge, so the skip that spares firmware issues
  that spend spares these too. The case that looks like a deadlock is a
  harness or workflow defect that wrongly reports the board gone: the fix is
  a harness change, which the skip holds. It is not one. The alert of spec
  070 AC-7 asks the maintainer to run `panelator-scheduler board back`,
  which writes `ok` from `bricked` and from `absent`; the issue is then
  taken at its rank. If a soak run on `main`, still on the defective
  harness, marks the board gone again before the fix merges, the chain
  blocks at verify and resumes on the next `board back`; verify then reads
  the HIL check of the PR's own head, which ran the corrected harness, and
  the PR merges. The maintainer may also merge such a fix by hand.
- **A test, not a generated file or a start-up check.** The workflow file
  must hold its filter literally (GitHub reads it), and the configuration is
  read once at service start, so neither can be derived from the other at
  run time. A test in the required suite makes a difference between them
  unmergeable, costs a few lines, and reports which glob is missing where.
  It lives in the scheduler's tests because it reads the block through the
  scheduler's loader, so the default counts when the key is missing.
  `tools/hil/test/workflows.test.ts` goes on pinning the workflow's own list
  (spec 106 AC-8, spec 182 AC-18) and is not changed.
- **Sets, not sequences.** Neither GitHub's filter nor `matchesAny` depends
  on the order of the globs. AC-1 writes the list in the workflow's order so
  the two read alike; AC-2 does not fail a reordering.
- **The mark on spec 070.** AC-1's sentence "`agents/scheduler.yaml` gains
  the block with its defaults" stops being true of `paths`, so it carries
  the mark. Spec 070 AC-5 and section 8 are not marked: the skip's rule and
  the triggers' contract are as written, and only the list they are given
  grows.

## 5. Interfaces and files

The implementation changes these files and no other. In this section only a
path the implementation may change is in backticks.

- `agents/scheduler.yaml` (sensitive path): the paths key of the firmware
  block and its comment, AC-1.
- `tools/scheduler/test/config.test.ts` (sensitive path): the comparing
  function and its test, AC-2. It parses the workflow file with the YAML
  package the scheduler's loader already uses.
- `tools/scheduler/test/firmware.test.ts` (sensitive path): the matcher and
  the skip with the deployed list, AC-3 and AC-5.
- `tools/scheduler/test/firmware-driver.test.ts` (sensitive path): the
  harness-only PR at verify, AC-4.
- `tools/scheduler/test/helpers/` (sensitive path): only if the tests above
  share the comparing function or the deployed list through a helper.
- `tools/README.md`: AC-6.
- `dev-logs/`: the implementation's log.

Not changed: the HIL workflow file under .github/workflows/, every file
under tools/scheduler/src/ and under tools/hil/, and the schemas.

**The tests that pin what this spec changes.** Searched on 2026-12-18: "spec
070" and its AC-1 in every test file of the repository, and the names of the
two files, the glob of the default list and the loader's constant for the
deployed configuration's path (defaultConfigPath) under tools/, web/,
backend/ and agents/.

- No existing assertion becomes false. The configuration test listed above
  asserts the loader's default list on a made-up file and, of the deployed
  block, only the check's name; it gains AC-2's test. The firmware test and
  the driver's firmware test listed above, and the loop's firmware test
  beside them, build their own firmware configuration with the default list
  and do not read the deployed one; the two listed gain the tests of AC-3 to
  AC-5, and the loop's is not changed.
- Hits that need no change: the static workflow test under tools/hil/test/
  (workflows.test.ts), which asserts the workflow's five globs and, of the
  deployed configuration, only the required checks; the scheduler's first
  end-to-end file (e2e-1.test.ts), which loads the deployed configuration
  and sets its firmware block to undefined; the scheduler tests that copy
  the deployed file and append a credentials block (the bin, question,
  credentials and credentialed-runs tests), which do not look at the
  firmware block; and the selection test of tools/test-affected/, which
  names the deployed configuration only as a changed path.

## 6. Verification

- `pnpm test` passes (`pnpm test:affected` runs the whole suite or the
  scheduler's tests for this diff, as AGENTS.md says), and
  `pnpm -F @panelator/scheduler typecheck` is clean.
- AC-2's test is shown to fail for the right reason: the implementation PR
  quotes its output with `agents/scheduler.yaml`'s `paths` set back to
  `["firmware/**"]` (the state of `main` before this spec), which names the
  four globs the configuration lacks, and its passing output with AC-1's
  value.
- The tests of AC-3 to AC-5 pass: each of the five paths makes a firmware
  PR and each of the five others does not; a harness-only PR that changes
  `tools/hil/src/run.ts` waits for the HIL check, runs fix on `fail` and
  bricks the board's state on `bricked`; the skip covers the five named
  paths and not the four others.
- No hardware check is asked for. The change is to which HIL checks the
  scheduler reads, and the recorded tests show it with the mocked GitHub;
  nothing is flashed and nothing on a panel is looked at (the rig has no
  panel, hardware/status.yaml). The implementation PR itself changes none
  of the five globs' paths, so the workflow does not run for it.
- After the merge the scheduler restarts itself (a change under agents/),
  and the implementation's dev-log quotes the first tick's service-log line
  with firmware on.

## 7. Open decisions

None.
