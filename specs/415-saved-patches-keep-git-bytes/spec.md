# 415. A saved patch holds the bytes git wrote

Status: written 2026-12-24 from the delivery-system design for issue #1090;
specs derived from that design need no maintainer approval (design section 11).
Marks [005-keep-unpushed-commits](../005-keep-unpushed-commits/spec.md) AC-1.
Not a correction of a landed spec (spec 200): spec 005 AC-1 says `commitsPatch`
returns "an empty string", which AC-1 here changes; the fix also reaches the
sweep's patch (spec [064](../064-disk-sweep-and-infra-health/spec.md) AC-3), the
conversation turn's restore and a new `.gitattributes`, which no criterion of
spec 005 describes; and spec 005's interfaces and files section does not name
the files of AC-3, AC-6 and AC-7.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [005-keep-unpushed-commits](../005-keep-unpushed-commits/spec.md)
(section 1: "nothing the pipeline produced is lost silently"; section 5: "A
saved patch applies with `git am` onto the base it was taken from"),
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-3 (a worktree's work is saved as a patch before the sweep removes it), and
the [delivery-system design](../../docs/delivery-system-design.md) section 10
("Small work skips layers": a bug spec hangs directly off a top design).

## 1. Goal

The scheduler saves work it is about to discard as a patch file: the commits
of a closed pull request, of a dropped branch or of a reset worktree (as a
`git am` mailbox), and uncommitted changes (as a `git diff --binary`). A later
run of the issue, or the maintainer, applies the file to get the work back.

Today every one of these files is corrupt when the work touches a file that
git diffs as text but that is not valid UTF-8. The scheduler runs git with
`encoding: "utf8"`, so Node decodes git's output into a string, and each byte
sequence that is not valid UTF-8 becomes U+FFFD. The string is then written
back as UTF-8. Git writes a file as a base85 binary patch only when it judges
the file binary (a NUL byte in its first 8000 bytes, or the `diff` attribute
unset); every other file is written as raw bytes in a text diff.

The repository tracks such files. When this spec was written, 27 of the 44
`.cbor` fixtures under schemas/product/fixtures/ had no NUL byte and were not
valid UTF-8, and no other tracked file was. Issue #994's retry applied the
saved `closed-pr` patch of pull request 1066, and
schemas/product/fixtures/time-unix-ms-text.cbor (67 bytes, first byte `0xa4`)
came back with U+FFFD in it.

Measured with git 2.56.1 on the scheduler's host while writing this spec, with
a commit that adds a NUL-free file holding the bytes `ff fe 80`:

- `git format-patch --stdout` read as a string and written back: `git am`
  succeeds and the file's bytes differ from the commit's. Read as a `Buffer`
  and written unchanged: `git am` restores the same bytes.
- `git diff --binary HEAD` read as a string and written back: for a changed
  tracked file `git apply` refuses the patch, and for a new file it succeeds
  and writes other bytes. Read as a `Buffer`: `git apply` restores the same
  bytes in both cases.

After this spec:

1. Every patch file the scheduler writes holds exactly the bytes git printed.
   Git's output is read as a `Buffer` and written without decoding.
2. The conversation turn's check that a turn changed nothing compares bytes,
   and its restore applies the bytes git printed.
3. A root `.gitattributes` marks `*.cbor` as binary, so git writes these
   fixtures as binary patches and shows no raw bytes of them in a diff,
   whoever makes the diff. A test fails when any tracked file would again be
   diffed as text while it is not valid UTF-8.

## 2. Out of scope

- Git output that the scheduler reads as text and does not save as a patch
  file: the diff handed to the review stage, the list of changed files, the
  lines a pull request adds, and every other call through the scheduler's
  text helpers. They stay decoded as UTF-8.
- Carriage returns. `git am` without `--keep-cr` drops the CR of a CRLF line
  whatever bytes the mailbox holds. That is a property of how a mailbox is
  applied, not of how it is saved, and this spec changes nothing about it.
- How and when a saved patch is applied. The scheduler replays no patch
  (spec 005 section 2), and no stage prompt changes.
- The names of the patch files, the log records that name them, and when a
  patch is saved. All stay as they are.
- Patches already on disk. A patch saved before this spec is built stays as
  it was written.
- Git attributes for any file other than `*.cbor`. AC-9's test names the file
  when another one needs a rule.

## 3. Acceptance criteria

In these criteria, the *probe file* is a file whose content has no byte `0x00`
and no byte `0x0d`, and is not valid UTF-8: for example the 14 bytes
`a1 63 61 62 63 1b ff fe 80 74 65 78 74 0a`. A test builds it from a byte
literal in a temporary repository whose path names carry no git attribute. No
test adds a tracked file with such content. Each test that uses the probe file
compares bytes with `Buffer` equality, never through a string.

**AC-1. `commitsPatch` returns git's bytes.**
Given a worktree whose `<head>` has commits that `<base>` does not,
when `commitsPatch(worktree, base, head = "HEAD")` is called,
then it returns a `Buffer` holding exactly the bytes that
`git format-patch --stdout <base>..<head>` wrote to its standard output, not
decoded and not re-encoded. Given no such commits, it returns a `Buffer` of
length 0. This amends spec 005 AC-1, which says "an empty string".
The test: a commit adds the probe file; the test asserts that the returned
bytes do not contain `GIT binary patch` (so git wrote a text diff), writes
them to a file unchanged, runs `git am` on the base in a second repository,
and asserts that the file there has the probe file's bytes.

**AC-2. `uncommittedPatch` returns git's bytes.**
Given a worktree with uncommitted changes (staged, unstaged or untracked),
when `uncommittedPatch(worktree)` is called,
then it returns a `Buffer` holding exactly the bytes its `git diff --binary
HEAD` call wrote to its standard output, and a `Buffer` of length 0 when
there is no change. What it does to the index before and after the diff stays
as it is.
The test: the worktree has the probe file untracked and a tracked probe file
with one byte changed; the returned bytes, written unchanged and applied with
`git apply` on a fresh worktree of the same commit, give both files their
bytes.

**AC-3. `savePatch` writes bytes unchanged.**
Given `savePatch` is called with the patch as bytes (a `Uint8Array`, which a
`Buffer` is),
when the bytes hold at least one byte other than space, tab, CR and LF,
then the file it creates holds exactly those bytes, under the name it gives
today (`<issue>-<timestamp>[-<kind>][-<n>].patch`, created exclusively).
When the bytes are empty or hold only those four whitespace bytes, it writes
no file and returns null, as it does today for such a string. `savePatch`
still accepts a string, which it writes as UTF-8 as today, so a caller that
has no patch can still pass `""`.

**AC-4. Every patch the driver and the loop save holds git's bytes.**
Given a step of the scheduler that saves a patch through `savePatch` or
`savePatchOutput` (in
tools/scheduler/src/chain/driver.ts the kinds `uncommitted`, `commits`,
`stale-branch`, `stray-pr`, `held`, `held-diverged`, `dropped`, `release`,
`closed-pr`, `deleted-branch`, `abandoned-uncommitted` and
`abandoned-commits`; in tools/scheduler/src/service/loop.ts the patch of a
stale claim),
when the work it saves touches a file that git writes as a text diff,
then the saved file holds exactly the bytes git printed for that work.
Worktree recovery, release, branch deletion, PR closure and stale claim
cleanup must preserve patches larger than 64 MiB. Stream the bytes to a
temporary file in the patch directory. Publish a nonempty file only after
both git and the file write succeed. Preserve write errors such as
`ENOSPC` so the scheduler can identify a full disk (spec 059).
If capture fails, keep the source branch or worktree available for retry.
A stale claim whose patch could not be saved stays on disk and cannot run
in that tick. The temporary and published files
belong to the internal, protected `scheduler-saved-patches` dataset. Restore
only completed patches.
Where the driver tests today whether
there is anything to save (a `.trim()` on the text), it tests the bytes to the
same effect: a patch is saved in exactly the cases it is saved today.
The tests: in a driver test that drives a real step over a repository pair, a
local commit that adds the probe file is dropped by the sync to the pull
request's remote head (spec 005 AC-3), and the saved `dropped` patch, applied
with `git am` onto that remote head, restores the probe file's bytes.

**AC-5. The `held-diverged` patch holds git's bytes.**
Given held work on the chain's branch and a local branch that went elsewhere
(the case in which `keepHeldWork` saves the branch's own commits as
`held-diverged`),
when one of those commits adds the probe file,
then the driver reads that `git format-patch --stdout` output as a `Buffer`
and saves it unchanged: the saved `held-diverged` file, applied with `git am`
onto the commit the diverged commit was made on, restores the probe file's
bytes. Which commits the patch holds stays as it is.
A test in the driver tests asserts this.

**AC-6. A conversation turn's check and restore work on bytes.**
Given a conversation turn starts in a worktree with uncommitted work, staged
or not,
when the turn ends,
then the driver decides whether the turn changed the worktree by comparing the
bytes of `uncommittedPatch` and of `git diff --cached --binary` before and
after (with the head, as today), not decoded strings. When it restores, the
two files it writes under the patches directory (`conversation-<uuid>.patch`
and `conversation-index-<uuid>.patch`) hold exactly the bytes read before the
turn, and `git apply` and `git apply --cached` run on them as today.
The test: the worktree holds the probe file untracked before the turn; the
turn writes to a file; after the step the probe file has its bytes and the
other work present before the turn is as it was. On `main` the probe file
comes back with other bytes.

**AC-7. The sweep's patch holds git's bytes.**
Given the `sweep_volume` action removes a worktree that has uncommitted
changes or commits not on its remote base (spec 064 AC-3),
when it saves the worktree's work,
then the file under `patches/sweep/` holds the bytes of `uncommittedPatch`,
then one byte `0x0a`, then the bytes of `commitsPatch`, when both are not
empty; the bytes of the one that is not empty, when the other is; and no file
is written when both are empty. This is the content it writes today, without
the decoding.
The test: a swept worktree has a commit that adds the probe file; the saved
file's bytes contain the probe file's content before its final `0a`
(`Buffer.includes`).

**AC-8. `.gitattributes` marks `*.cbor` binary.**
Given the repository root on `main`,
when the implementation has merged,
then the root has a file `.gitattributes` holding the line `*.cbor binary`,
and for every tracked `.cbor` file `git check-attr diff` answers `unset`. No
tracked file's content changes because of the attribute. If, when the
implementation is written, AC-9's test names a tracked file that this line
does not cover, the implementation adds a `binary` line for that file's
extension or path to the same file, and nothing else.

**AC-9. A test holds text-diffed files to valid UTF-8.**
Given the tracked files of the repository (`git ls-files -z`, regular files
that exist in the working tree),
when the root suite runs,
then a test fails, naming each file, when a file has no `0x00` in its first
8000 bytes, is not valid UTF-8 as a whole, and does not have the `diff`
attribute `unset` (asked of git with `git check-attr`). Its failure message
says to add a `binary` rule for the file to the root `.gitattributes`. The
test passes on the completed tree. It creates no file.

**AC-10. Nothing else changes.**
Given the completed implementation,
when its diff is read,
then git calls that are not listed in AC-1, AC-2, AC-5 and AC-6 still decode
their output as UTF-8. Calls that return patches in memory retain the
64 MiB limit. Direct file output under AC-4 has no child process buffer
limit. Published patch names, log records and stage prompts stay the same.

## 4. Interfaces and files

The implementation changes or adds:

- `tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml` classify
  temporary patch output alongside saved patches (AC-4).
- `tools/scheduler/test/driver-large-patch.test.ts` exercises large patch
  recovery and failed publication (AC-4).
- `tools/scheduler/src/runner/worktree.ts`: `commitsPatch` and
  `uncommittedPatch` return a `Buffer` (AC-1, AC-2). The file's text helper
  for every other git call stays.
- `tools/scheduler/src/state/patches.ts`: `savePatch` takes bytes or a string
  and tests emptiness on bytes (AC-3).
- `tools/scheduler/src/chain/driver.ts`: the callers of the two functions and
  of `savePatch` (AC-4), the format-patch call of the `held-diverged` patch
  (AC-5), and the conversation turn's comparison and restore (AC-6).
- `tools/scheduler/src/actions/sweep-volume.ts`: the sweep's saved file
  (AC-7).
- `tools/scheduler/src/service/loop.ts`: save the stale claim's patch before
  removing the claim (AC-4).
- `tools/scheduler/test/worktree.test.ts`: the tests of AC-1 and AC-2. Its
  spec 005 tests of `commitsPatch` assert `toBe("")`, `startsWith("From ")`
  and `toContain` on the returned value as a string, and its tests of
  `uncommittedPatch` use `toContain` on it; they change to assert on bytes
  (length 0; the same text looked for in the bytes).
- `tools/scheduler/test/state.test.ts`: the test of AC-3 (bytes in, the same
  bytes in the file; whitespace-only bytes save nothing).
- `tools/scheduler/test/driver-2.test.ts`: the test of AC-4, built on the
  file's spec 005 AC-3 test of a diverged local commit.
- `tools/scheduler/test/driver-1.test.ts`: the tests of AC-5 (beside the
  file's `held-diverged` test) and AC-6 (beside its test that a conversation
  write is reverted).
- `tools/scheduler/test/sweep.test.ts`: the test of AC-7.
- `tools/scheduler/test/`: a helper the tests above share, or a new test file
  for one of them where an existing file would grow too long.
- `.gitattributes` (new, at the repository root): the line AC-8 gives, and a
  further line only in the case AC-8 names.
- `tools/test-affected/test/text-diffed-files.test.ts` (new): the tests of
  AC-8 and AC-9. It runs git in the repository root, which it finds from its
  own location as the other test files of that package do. It lives in this
  package *(agent's call)* because the root suite runs only test files under
  tools/ and the web checks, and spec
  [413](../413-python-bytecode-git-ignored/spec.md) puts its test of the
  tracked tree in the same package.

Every path above under tools/scheduler/ is a sensitive path; the two new files
outside it are not.

Other tests read for this spec need no change: the driver, sweep and
end-to-end tests that read a saved patch read the file from disk as UTF-8 and
look for ASCII text in it, the tests of `savePatch` in
tools/scheduler/test/findings.test.ts and tools/scheduler/test/state.test.ts
pass strings, which AC-3 keeps, and no test replaces `commitsPatch` or
`uncommittedPatch` with a double.

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them:

- The tests named in AC-1 to AC-7, in the files section 4 gives. Each one
  that uses the probe file compares bytes.
- The test of AC-8: for every tracked `.cbor` file, `git check-attr diff`
  answers `unset`.
- The test of AC-9.

A step of the CI workflow: the scheduler package's typecheck
(`pnpm -F @panelator/scheduler typecheck`, a step of .github/workflows/ci.yml,
which this spec does not change). It fails while a caller still uses the
value of `commitsPatch` or `uncommittedPatch` where only a string fits.

For the implement stage, once, before the change to the sources: the new
tests of AC-1, AC-2, AC-4, AC-5, AC-6 and AC-7 fail on `main`'s sources, and
the test of AC-9 fails before `.gitattributes` exists, naming `.cbor` files
under schemas/product/fixtures/. The stage reports this, and every file of
another kind that the test names, in the pull request's description. No criterion rests on that
report: each is held by its test on the completed tree.

For the review, by reading:

- The calls whose output a patch file or the conversation turn's comparison
  receives read it as a `Buffer`: `commitsPatch` and `uncommittedPatch` in
  tools/scheduler/src/runner/worktree.ts, and the held-diverged
  `git format-patch` call and the two `git diff --cached --binary` calls in
  tools/scheduler/src/chain/driver.ts. The bytes a patch file receives from
  them never pass through a string (`toString`, a template literal, `join`,
  string concatenation) on the way (AC-1, AC-2, AC-4 to AC-7). The
  `git diff --binary` call of `patchId` in
  tools/scheduler/src/chain/merge-freshness.ts saves no patch file and stays
  decoded (AC-10).
- The conversation turn's comparison uses byte equality (AC-6).
- The list of changed files holds only the paths of section 4 (AC-10), and
  no tracked file with the probe file's kind of content is added.
- `.gitattributes` holds the line of AC-8.

## 6. Open decisions

None.
