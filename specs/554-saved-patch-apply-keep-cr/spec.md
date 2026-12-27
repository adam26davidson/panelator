# 554. A saved commits patch is named with `git am --keep-cr`

Status: written 2026-12-27 from the delivery-system design for issue #1701;
specs derived from that design need no maintainer approval (design section 11).
Marks [005-keep-unpushed-commits](../005-keep-unpushed-commits/spec.md)
section 5. Not a correction of a landed spec (spec 200): the two texts of
AC-2 and AC-3 change what a stage is told, which no criterion of spec 005,
113 or 284 describes, and spec 005's interfaces and files section does not
name tools/scheduler/test/driver-1.test.ts.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [005-keep-unpushed-commits](../005-keep-unpushed-commits/spec.md)
(section 1: "nothing the pipeline produced is lost silently"; section 5: "A
saved patch applies with `git am` onto the base it was taken from"),
[415-saved-patches-keep-git-bytes](../415-saved-patches-keep-git-bytes/spec.md)
section 2 (carriage returns left out of its scope),
[113](../113-retried-chain-starts-from-closed-pr/spec.md) AC-4 and
[284](../284-dropped-work-and-earlier-answers-reach-the-next-run/spec.md) AC-3 (the
texts that point a stage to a saved patch), and the
[delivery-system design](../../docs/delivery-system-design.md) section 10
("Small work skips layers": a bug spec hangs directly off a top design).

## 1. Goal

The scheduler saves commits it is about to drop as a `git format-patch
--stdout` mailbox (`commitsPatch` in tools/scheduler/src/runner/worktree.ts),
and the next run of the issue is told the patch's path in its `held_work`
input. Since spec 415 the file holds exactly the bytes git printed, the
carriage returns of CRLF lines included. But `git am` splits the mailbox
with `git mailsplit`, which removes the CR of every line ending in CRLF
unless `--keep-cr` (or `am.keepcr`) is given. The repository tracks CRLF
files (the CSVs under hardware/carrier/kicad/carrier/ and
sdk/conformance/fonts/LICENSE-unifont).

Measured with git 2.56.1 on the scheduler's host while writing this spec:

- a commit that adds a file holding `crlf\r\nline\r\n`, saved with `git
  format-patch --stdout` and applied with plain `git am` onto its base:
  the apply succeeds and the file holds `crlf\nline\n`;
- a commit that changes a line of a file the base tracks with CRLF line
  ends: plain `git am` stops with `Patch failed at 0001`;
- both patches applied with `git am --keep-cr`: the apply succeeds and the
  files hold the commits' bytes.

So the mailbox already keeps every byte, and only the apply command loses
them. After this spec, each text that names a saved commits patch to a
stage says to apply it with `git am --keep-cr`, and a test holds that a
saved patch of CRLF work applied that way gives back the commits' bytes.

*(agent's call)* The issue offered two fixes: say `--keep-cr` where a
saved patch is named, or save the commits in a form that keeps every byte
whatever the apply command (a `git bundle`, say). This spec takes the first.
The mailbox holds the bytes already (measured above), so a different form
fixes nothing the file lacks. A bundle would change the saved file's format,
which the sweep's patch relies on (spec 415 AC-7 joins the uncommitted diff
and the commits mailbox into one file), and spec 415 section 2 keeps the
names and the form of the patch files as they are. Setting `am.keepcr` in
the repository's configuration is ruled out too: the worktrees share one
`.git/config` with the maintainer's checkout and every other worktree on the
host, and it would not reach a person applying the patch in another clone.

## 2. Out of scope

- The form, name and content of a saved patch, and when one is saved. All
  stay as spec 005 and spec 415 leave them.
- Uncommitted-work patches (`uncommittedPatch`, `git diff --binary`). They
  are applied with `git apply`, which keeps carriage returns.
- The comments the scheduler posts on a pull request it closes or on an
  abandoned issue ("Its commits are saved as a patch", and the abandonment
  text in tools/scheduler/src/chain/machine.ts). They name no path, and the
  closed pull request's commits stay on origin at `refs/pull/<n>/head`, which
  a fetch gives back byte for byte.
- Replaying a saved patch automatically (spec 005 section 2), and any stage
  prompt under agents/.
- Patches already on disk: they need nothing, since they hold the bytes.

## 3. Acceptance criteria

In these criteria the *apply sentence* is exactly:

> Apply the patch with `git am --keep-cr`: plain `git am` drops the carriage return of every CRLF line.

with its backticks, as one exported constant `KEEP_CR_APPLY` of
tools/scheduler/src/chain/driver.ts that both texts below use.

**AC-1. A saved commits patch of CRLF work applies with `git am --keep-cr`.**
Given a repository whose base commit tracks a file with CRLF line ends, and
a worktree whose head has one commit that changes a line of that file
(keeping its CRLF ends) and adds a new file holding `crlf\r\nline\r\n`,
when `commitsPatch(worktree, base)` is called, the returned bytes are written
to a file unchanged, and `git am --keep-cr <file>` is run on the base in a
second repository,
then the apply succeeds and both files there hold, compared as `Buffer`s,
exactly the bytes of the commit's files. The test also asserts that the
returned bytes contain `\r\n` (the mailbox holds the carriage returns). The
test builds the files from byte literals in a temporary repository with no
`.gitattributes`, and runs git there with `-c core.autocrlf=false`. No
tracked file of the repository is added for it.

**AC-2. The dropped-work line names the apply command.**
Given a spec, design, plan or implement stage with no pull request bound,
whose chain records dropped work on its own branch (spec 284 AC-3),
when its `held_work` text is built,
then each entry with a saved patch reads as today (`... Its commits are saved
as a patch at <path> on this machine.`) followed by one space and the apply
sentence, and an entry with no saved patch reads exactly as today (`... No
patch of it was saved.`), without the apply sentence.

**AC-3. The earlier chain's pointer names the apply command.**
Given such a stage whose chain records a closed pull request of an earlier
chain on its branch (spec 113 AC-4),
when its `held_work` text is built,
then with a saved patch the pointer reads `... Its commits are saved as a
patch at <path> on this machine and stay on origin at refs/pull/<n>/head.`
followed by one space, the apply sentence, one space and the closing
sentence it ends with today; with no saved patch it reads exactly as today
(`... No patch of it was saved and stay on origin at refs/pull/<n>/head.`
and the closing sentence), without the apply sentence.

**AC-4. The doc comment of `commitsPatch` names the apply command.**
Given tools/scheduler/src/runner/worktree.ts,
when the implementation has merged,
then the doc comment of `commitsPatch` says the mailbox is applied with
`git am --keep-cr`, and nothing else in the function changes.

## 4. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: the exported constant
  `KEEP_CR_APPLY`; `unheldWorkText` (AC-2) and `closedWorkPointer` (AC-3)
  append it where a patch path is named.
- `tools/scheduler/src/runner/worktree.ts`: the doc comment of
  `commitsPatch` (AC-4).
- `tools/scheduler/test/worktree.test.ts`: a new test for AC-1 in the
  `commitsPatch (spec 005)` block or beside it.
- `tools/scheduler/test/driver-1.test.ts`: the spec 113 AC-4 test that
  asserts the whole pointer with `toBe` (the `spec-7` pointer with a saved
  patch) and the spec 284 AC-3 test that asserts the dropped entries with
  `toEqual` gain the apply sentence (AC-2, AC-3); the latter test, for its
  entry with no saved patch, and the spec 113 AC-4 test of the pointer with
  no saved patch assert that those texts hold no `--keep-cr`.
- specs/005-keep-unpushed-commits/spec.md: a mark on section 5, made by
  this spec's own pull request; the implementation does not change it.

The searches for tests that pin these texts ("saved as a patch at", "No patch
of it was saved", "stay on origin at refs/pull", and "spec 005" in the test
files) found, besides driver-1.test.ts, tools/scheduler/test/e2e-3.test.ts,
whose assertions (a "toContain" on the entry up to "refs/pull/<n>/head.", and a
regular expression ending in "on this machine\.") stay true with the apply
sentence appended, so it needs no change; the spec 005 tests in
driver-2.test.ts and state.test.ts assert no text this spec changes. No file
under agents/ changes. No persistent data store is added, moved or
reclassified.

No other file is created or modified.

## 5. Verification

- `pnpm test` from the repository root runs the tests of AC-1, AC-2 and AC-3
  (tools/scheduler/test/worktree.test.ts and
  tools/scheduler/test/driver-1.test.ts); CI's required `test` check
  carries them.
- The review checks by reading the head: `KEEP_CR_APPLY` holds the apply
  sentence exactly, both texts use the constant rather than a copy, the doc
  comment of AC-4 says `git am --keep-cr`, and the list of changed files is
  within the backticked files of section 4.
- The implement stage runs, once before the change, the AC-1 test with plain
  `git am` in place of `git am --keep-cr` and reports in the pull request's
  description that it fails; the review reads that as a claim, and AC-1 rests
  on the test itself.

## 6. Open decisions

None.
