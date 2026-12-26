# 508. The other specs that name the old end-to-end test file name the split files

Status: written 2026-12-26 from the delivery-system design for issue #1581;
specs derived from that design need no maintainer approval (design section 11).
It marks no text: its implementation PR corrects file names in 23 landed specs
directly, as section 3 gives them, the convention of specs 047, 087, 177 and
340 for a wrong pointer with nothing to preserve.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 6.2 (a reviewed PR for every change to repository
content); [340-specs-name-the-split-e2e-files](../340-specs-name-the-split-e2e-files/spec.md)
section 2 (which left these mentions to a finding) and section 1 (the form of
the fix); [047-spec-017-cites-stages-section](../047-spec-017-cites-stages-section/spec.md)
and [087-spec-041-schemas-not-a-sensitive-path](../087-spec-041-schemas-not-a-sensitive-path/spec.md)
(the convention: the implementation PR edits the landed text);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
section 2 (an implementation PR may edit a spec its own spec lists).

## 1. Goal

An agent that follows a landed spec to the end-to-end test it names finds a
file that exists and holds that test.

### What is wrong today

PR #474 (issue #360) split `tools/scheduler/test/e2e.test.ts` into
`e2e-1.test.ts` to `e2e-10.test.ts` and `e2e-event-kinds.test.ts`, and
removed it; later changes added more `e2e-*.test.ts` files beside them, such
as `e2e-aws.test.ts`, `e2e-firmware.test.ts` and `e2e-sweep.test.ts`. Spec
340 corrected the 23 specs and two plans issue #789 named. 23 more landed
specs, those of section 4, still write the bare name `e2e.test.ts`, 26 times
in all, in their interfaces, criteria or verification text.

### The fix

As spec 340 did: each mention names the split file that now holds the test it
speaks of. Where a mention speaks of every recorded chain, or of a property of
all of them, it names the files together as `e2e-*.test.ts`, the form of spec
340 and of the header comment of `tools/scheduler/test/helpers/e2e-chain.ts`.
Where a mention offered `e2e.test.ts` as one of two places a test might go and
the test went to the other, the alternative is removed *(agent's call: the
test lives in no end-to-end file, so no split file is right for it)*. No
criterion asks anything new: only where its test lives is corrected.

## 2. Out of scope

- Any test or code change, and any move of a test between files.
- A mark under spec 039 on the corrected specs. The earlier text is a file
  name that is no longer right, with nothing to preserve.
- Spec 131 line 131, which says spec 064 lists its AC-7 cases under
  `e2e.test.ts` when they are in `e2e-sweep.test.ts`: it records the drift
  spec 131 found and left to a finding, the drift this spec corrects in spec
  064, so it is right as it is.
- Specs 134, 167, 177, 194 and 201, the two lines of spec 057 that spec 340
  AC-2 keeps, and spec 340 itself: each names the old file as a record of the
  split or of what was true then.
- The mentions of `loop.test.ts` and `driver.test.ts`, which the same PR #474
  split. They are issue #1582's, also where they share a line with a mention
  of this spec (for example spec 042 line 176 and spec 099 lines 378 to 380).
  On such a line each change replaces only its own words, so the two apply in
  either order.
- Plans: issue #1581 names only `spec.md` files.
- Whether every recorded run a spec's section 6 lists still exists as written.
  For spec 022, the runs with the fake `aws` command are tested in
  `aws.test.ts`, which its line 301 already names, and in `loop-6.test.ts`
  ("Scheduler.tick AWS step"), and no end-to-end file holds them; its one
  end-to-end run is "every earlier recorded chain unchanged", hence the
  `e2e-*.test.ts` form there. This spec's stage records that as a finding.
- `docs/charter.md`, and `docs/delivery-system-design.md` beyond its
  `## Children` section: not touched.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as text.

- AC-1. **Each mention names the file that holds its test.** Given the 23
  files of section 4, when an agent reads the lines listed under "The
  replacements" below, then each carries the new text given there. Line
  numbers are those of `main` at af07a375; a line that has moved since, or
  that issue #1582's PR has rewritten around the words this spec replaces, is
  found by its text. If a test has moved to another file by the time of the
  implementation, the mention names the file that then holds it, and the pull
  request's description says so.
- AC-2. **No pointer to the removed file is left in them.** Given the same 23
  files, then none contains `e2e.test.ts` preceded by neither a hyphen, a
  slash nor a word character.
- AC-3. **Every file named exists.** Given each file name the replacements put
  in place of the old one, then `tools/scheduler/test/` holds that file, and
  it contains the test or block the mention speaks of; the form with `*`
  matches the end-to-end files there.
- AC-4. **Nothing else changes.** Given the implementation PR's diff, then it
  changes only the 23 files of section 4, in them only the listed lines, and
  on each line only the listed text; no line is reflowed, no mark is added,
  and no text marked `(maintainer answer, question #<id>)` changes.
- AC-5. **The documentation checks pass.** Given the change, when
  `pnpm test:docs` runs from the repository root, then it passes.

### The replacements

Name only: on these lines `e2e.test.ts` becomes the new name, and the text
around it stays.

| File | Lines | New name | What it holds |
|---|---|---|---|
| `specs/007-telegram-channel/spec.md` | 374 | `e2e-1.test.ts` | the block "Telegram recorded chains" |
| `specs/008-agent-registry/spec.md` | 508 | `e2e-8.test.ts` | the block "standing agents: recorded runs through the real runner and mocked App" |
| `specs/015-chain-keeps-its-work/spec.md` | 304 | `e2e-5.test.ts` | the block "the chain keeps its work (spec 015 AC-12)" |
| `specs/029-design-stage/spec.md` | 297 | `e2e-9.test.ts` | the block "the design stage (spec 029)" |
| `specs/031-design-files-children/spec.md` | 420 | `e2e-3.test.ts` | the block "a design's planned children (spec 031)" |
| `specs/045-standing-agent-waits-out-network-outage/spec.md` | 298 | `e2e-8.test.ts` | the spec 045 tests, beside "retries a failed standing run once and then records one finding and notification" |
| `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md` | 390 | `e2e-7.test.ts` | the block of spec 060 AC-10 |
| `specs/064-disk-sweep-and-infra-health/spec.md` | 369 | `e2e-sweep.test.ts` | the two blocks of spec 064 AC-7 |
| `specs/065-scheduler-reserves-spec-and-adr-numbers/spec.md` | 297 | `e2e-5.test.ts` | the block of spec 065 AC-7 |
| `specs/067-incomplete-request-is-sent-back-for-completion/spec.md` | 274, 358 | `e2e-3.test.ts` | the block "an incomplete request is sent back for completion (spec 067 AC-5)" |
| `specs/070-test-board/spec.md` | 454 | `e2e-firmware.test.ts` | the block "end to end: firmware (spec 070)" |
| `specs/071-spec-pr-moves-its-spec/spec.md` | 266 | `e2e-6.test.ts` | the block of spec 071 AC-7 |
| `specs/099-beyond-github-rest-on-the-credential-store/spec.md` | 380 | `e2e-9.test.ts` | the block "requests, alerts and the credential check (spec 099 section 6)" |
| `specs/100-host-outage-pauses-scheduler/spec.md` | 372 | `e2e-10.test.ts` | the block of spec 100 AC-9 and AC-10 |
| `specs/101-out-of-scope-check-failure-costs-nothing/spec.md` | 159, 309 | `e2e-7.test.ts` | the spec 101 AC-7 test, in the block of spec 060 AC-10 |

With other words: on these lines the text on the left becomes the text on the
right, because the mention covers several files, or none.

- `specs/022-delivery-aws-account/spec.md`
  - line 306: `` `e2e.test.ts`; `` becomes ``the `e2e-*.test.ts` files;``
- `specs/030-beyond-github/spec.md`
  - line 618: ``in `e2e.test.ts`;`` becomes
    ``in `e2e-9.test.ts` and `e2e-sweep.test.ts`;``
- `specs/042-poller-handler-failure-is-not-an-outage/spec.md`
  - line 176: the words `` or `e2e.test.ts` `` are removed, so that the
    file named before them is followed directly by `: AC-4`
- `specs/043-telegram-connects-with-backoff/spec.md`
  - line 230: the words `` or `e2e.test.ts` `` are removed, so that the
    file named before them is followed directly by `: AC-3`
- `specs/058-loop-test-polls-for-the-started-chain/spec.md`
  - line 71: `` `e2e.test.ts`; `` becomes ``the `e2e-*.test.ts` files;``
- `specs/059-full-disk-postpones-runs/spec.md`
  - line 325: `` `e2e.test.ts` (AC-6) `` becomes
    `` `e2e-3.test.ts`, `e2e-8.test.ts` and `e2e-10.test.ts` (AC-6) ``
- `specs/068-beyond-github-aws-and-events/spec.md`
  - line 765: ``(`e2e.test.ts`,`` becomes ``(`e2e-aws.test.ts`, `e2e-9.test.ts`,``
  - line 962: `` `e2e.test.ts` and `` becomes
    `` `e2e-aws.test.ts`, `e2e-9.test.ts` and ``
- `specs/129-console-deploy/spec.md`
  - line 425: ``of `e2e.test.ts` unchanged`` becomes
    ``of the `e2e-*.test.ts` files unchanged``

Why these files, where the line alone does not say:

- Spec 022's recorded runs: see section 2. Its one end-to-end run, no `aws`
  block with every earlier chain unchanged, is all the end-to-end files.
- Spec 030 section 6's runs are the requests, alerts, first contact and
  credential check in `e2e-9.test.ts` (its block cites spec 099 section 6,
  which amends spec 030 section 6) and the infra health runs in
  `e2e-sweep.test.ts` ("infra health runs (spec 064 AC-7, spec 030 section
  6)").
- Spec 042 AC-4 is tested in `tools/scheduler/test/loop-2.test.ts` ("a GitHub
  error while posting the answer is a handler failure, not a Telegram outage
  (spec 042 AC-4)") and spec 043 AC-3 and AC-4 in
  `tools/scheduler/test/loop-6.test.ts` ("Telegram attaches when connected
  (spec 043)"); no end-to-end file tests either. The file before the removed
  words is issue #1582's to correct.
- Spec 058 line 71 speaks of the bounded polling loops of the end-to-end
  tests, now in every split file.
- Spec 059 AC-6's worlds are "a full volume postpones runs (spec 059 AC-6)"
  in `e2e-3.test.ts`, the standing agent postponed on a low state volume
  ("spec 059 AC-3, AC-6") in `e2e-8.test.ts`, and the full temp volume
  ("spec 059 AC-6's first world") in `e2e-10.test.ts`.
- Spec 068 AC-10's worlds are the three blocks of `e2e-aws.test.ts` and, for
  its third bullet (a request's send and answer are one `maintainer.contact`
  event each), the credential-check block of `e2e-9.test.ts`.
- Spec 101 line 159 names the unit and recorded tests its criteria use; its
  recorded world (AC-7) is in `e2e-7.test.ts`.
- Spec 129 line 425 speaks of every recorded chain.

## 4. Interfaces and files

No code, schema, test or prompt changes. The implementation PR edits these
files, on the lines section 3 lists:

- `specs/007-telegram-channel/spec.md`
- `specs/008-agent-registry/spec.md`
- `specs/015-chain-keeps-its-work/spec.md`
- `specs/022-delivery-aws-account/spec.md`
- `specs/029-design-stage/spec.md`
- `specs/030-beyond-github/spec.md`
- `specs/031-design-files-children/spec.md`
- `specs/042-poller-handler-failure-is-not-an-outage/spec.md`
- `specs/043-telegram-connects-with-backoff/spec.md`
- `specs/045-standing-agent-waits-out-network-outage/spec.md`
- `specs/058-loop-test-polls-for-the-started-chain/spec.md`
- `specs/059-full-disk-postpones-runs/spec.md`
- `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md`
- `specs/064-disk-sweep-and-infra-health/spec.md`
- `specs/065-scheduler-reserves-spec-and-adr-numbers/spec.md`
- `specs/067-incomplete-request-is-sent-back-for-completion/spec.md`
- `specs/068-beyond-github-aws-and-events/spec.md`
- `specs/070-test-board/spec.md`
- `specs/071-spec-pr-moves-its-spec/spec.md`
- `specs/099-beyond-github-rest-on-the-credential-store/spec.md`
- `specs/100-host-outage-pauses-scheduler/spec.md`
- `specs/101-out-of-scope-check-failure-costs-nothing/spec.md`
- `specs/129-console-deploy/spec.md`

No test pins this text: a search of the test files for these specs' paths and
for the old file name finds none that asserts a changed line, so no test file
changes.

None of the 23 is a sensitive path: agents/sensitive-paths.txt lists the
spec.md of specs 001 and 006 only among the specs, so the ordinary review
applies to the implementation PR, whose diff is documentation only. The spec
PR also lists this spec under the Children section of
docs/delivery-system-design.md, which is a sensitive path, so the security
review runs on the spec PR (spec 006 AC-9). This spec adds, moves and
reclassifies no persistent data store, and plans no change to the charter, to
a protected maintainer decision, or to how either is enforced.

## 5. Verification

- CI's required `test` check runs `pnpm test:docs` on the implementation PR,
  whose diff is documentation only (AC-5). The implement stage runs the same
  command and includes its output.
- The review reads the pull request's diff against the replacements of
  section 3 (AC-1, AC-4), searches the 23 files of section 4 for
  `e2e.test.ts` with its search tool and finds no hit other than one preceded
  by a hyphen, a slash or a word character (AC-2), and finds each named file,
  and the test or block it is named for, under `tools/scheduler/test/`
  (AC-3).

## 6. Open decisions

None.
