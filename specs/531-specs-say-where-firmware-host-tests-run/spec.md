# 531. Landed specs say that the firmware's host build and tests run in `check-host.sh`, not in `pnpm test`

Status: written 2026-12-27 from the delivery-system design for issue #1606;
specs derived from that design need no maintainer approval (design section 11).
It marks no text: its implementation PR corrects one passage in each of six
landed specs (233, 247, 287, 348, 349 and 413, all built: issues #994, #995,
#1113, #908, #912 and #1088 closed) directly, as section 3 gives them, the
convention of specs 047, 087, 340 and 508 for a wrong statement with nothing
to preserve.
Not a correction of one landed spec (spec 200): six specs are touched.
Class: bug. Domain: backend *(agent's call: the work is the text of six
specs, which no profile owns; spec 508 and 512 chose the same domain for the
same kind of work)*. No sensitive path.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design); [376-firmware-assets](../376-firmware-assets/spec.md) section 6 (the
wording these passages take); [508-more-specs-name-the-split-e2e-files](../508-more-specs-name-the-split-e2e-files/spec.md)
and [340-specs-name-the-split-e2e-files](../340-specs-name-the-split-e2e-files/spec.md)
(the convention: the implementation PR edits the landed text);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
section 2 (an implementation PR may edit a spec its own spec lists).

## 1. Goal

A stage that builds a firmware or wire change from a landed spec knows that a
green `pnpm test` says nothing about the firmware's host build and tests, and
that `firmware/scripts/check-host.sh` is what runs them.

### What `main` has today

- `package.json`'s `test` script is `node tools/test-affected/src/full-suite.ts`,
  which admits one whole suite per host and then runs vitest's own CLI (spec
  460). It runs no firmware build and no `ctest`.
- The firmware's host tests and the generator tests are registered with
  `ctest` in `firmware/test/host/CMakeLists.txt` and run by
  `firmware/scripts/check-host.sh`. CI runs that script as the step "Firmware
  host checks" of its `firmware-host` job (`.github/workflows/ci.yml`), one of
  the jobs the required `test` check needs.
- The vitest files that name the script (`tools/hil/test/clang-format.test.ts`,
  `tools/hil/test/workflows.test.ts`, `tools/scheduler/test/profiles.test.ts`)
  check its formatting and the workflow's steps; none runs it.
- Spec 376 section 6 says this correctly: "CI runs it in the `firmware-host`
  job, part of the required `test` check. `pnpm test` runs none of these."
- Six landed specs say otherwise. Issue #1606 names three, the verification
  sections of specs 233, 247 and 349. A search of every `specs/*/spec.md` for
  `pnpm test` within a few lines of `check-host`, `host build`, `host test`,
  `ctest` or `generator's test` finds the same statement in three more
  places: spec 233 AC-2 ("run by `pnpm test`"), the verification sections of
  specs 287 and 348, and the account of `main` in spec 413 section 1. The
  issue says "other wordings may exist", and its reason (a stage taking a
  green `pnpm test` as proof that the host tests ran) holds for each of them,
  so this spec corrects all six *(agent's call)*.

### The fix

Each passage says what spec 376 says: `firmware/scripts/check-host.sh` runs
the host build and tests, CI runs it in the `firmware-host` job, part of the
required `test` check, and `pnpm test` runs the vitest files only. What a
passage says `pnpm test` runs that `pnpm test` does run (a vitest file, the
`tools/hil` unit tests) stays with `pnpm test`. No criterion asks anything
new: spec 233 AC-2 still asks that the host build pass with the fixtures, and
only the words saying where it runs change.

## 2. Out of scope

- Any code, test, workflow or `package.json` change. Whether `pnpm test`
  should run the host checks is not asked.
- A mark under spec 039 on the corrected specs: the earlier text misdescribes
  `main`, with nothing to preserve.
- Spec 376, which is already right, and the specs whose verification puts
  `check-host.sh` beside `pnpm test` as a separate step or in CI's `test` job
  (for example specs 106, 128, 130, 183, 191, 242, 286, 309 and 444): they do
  not say `pnpm test` runs it.
- Spec 109 and the profiles under `agents/profiles/`, which name
  `check-host.sh` and `pnpm test` as two instructions.
- `docs/charter.md`, and `docs/delivery-system-design.md` beyond its
  `## Children` section: not touched.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as text.
Line numbers are those of `main` at 3534494b; a passage that has moved since
is found by its text.

- AC-1. **Each passage says where the host tests run.** Given the six files of
  section 4, when an agent reads the passages listed under "The replacements"
  below, then each carries the new text given there in place of the old text,
  and the text around it is unchanged.
- AC-2. **No corrected passage says `pnpm test` runs the host checks.** Given
  the six passages as replaced, then none of them says or implies that
  `pnpm test` builds the firmware for the host, runs `ctest`, runs the
  generator's tests or runs `firmware/scripts/check-host.sh`; each that names
  the host build or tests names `firmware/scripts/check-host.sh` and CI's
  `firmware-host` job as where they run.
- AC-3. **Nothing else changes.** Given the implementation PR's diff, then it
  changes only the six files of section 4, in them only the passages listed,
  and no text marked `(maintainer answer, question #<id>)`; no other line is
  reflowed and no mark is added.
- AC-4. **The documentation checks pass.** Given the change, when
  `pnpm test:docs` runs from the repository root, then it passes.

### The replacements

The old text is given as it reads on `main`, its line breaks shown as spaces;
the new text is wrapped like the lines around it.

- `specs/233-backend-board-time/spec.md`, AC-2, line 150: the words
  ``(`firmware/scripts/check-host.sh`, run by `pnpm test`)`` become
  ``(`firmware/scripts/check-host.sh`, run by CI's `firmware-host` job, part
  of the required `test` check, and not by `pnpm test`)``; the rest of the
  sentence stays.
- `specs/233-backend-board-time/spec.md`, section 6, lines 431 to 436: the
  bullet

  > `pnpm test` passes, including the firmware host build and tests
  > (`firmware/scripts/check-host.sh`) with the `time` fixtures in the index,
  > `tools/schema-types/test/schema-types.test.ts` with the new schemas and
  > `web/checks.test.ts` with the regenerated types; running the regenerate
  > command on the finished tree leaves `git status` clean.

  becomes two bullets:

  > - `firmware/scripts/check-host.sh` passes: the firmware host build and
  >   tests with the `time` fixtures in the index. CI runs it in the
  >   `firmware-host` job, part of the required `test` check; `pnpm test`
  >   runs none of these.
  > - `pnpm test` passes, including
  >   `tools/schema-types/test/schema-types.test.ts` with the new schemas and
  >   `web/checks.test.ts` with the regenerated types; running the regenerate
  >   command on the finished tree leaves `git status` clean.

- `specs/247-firmware-board-time/spec.md`, section 6, lines 608 to 610: the
  bullet

  > `pnpm test` passes, including the firmware host build and tests
  > (`firmware/scripts/check-host.sh`) with the `time` fixtures in the tables,
  > `test_time.c`, the generator's tests and the `tools/hil` unit tests.

  becomes two bullets:

  > - `firmware/scripts/check-host.sh` passes: the firmware host build and
  >   tests with the `time` fixtures in the tables, `test_time.c` and the
  >   generator's tests. CI runs it in the `firmware-host` job, part of the
  >   required `test` check; `pnpm test` runs none of these.
  > - `pnpm test` passes, including the `tools/hil` unit tests.

- `specs/287-host-build-generators-run-once/spec.md`, section 6, lines 224
  to 227: the bullet

  > `pnpm test` from the repository root (through `pnpm test:affected`, which
  > runs the whole suite for a diff under firmware/) passes, including
  > `firmware/scripts/check-host.sh` with the new step and the tests of AC-3
  > under `ctest`; its output is in the implementation's final message.

  becomes

  > - `pnpm test` from the repository root (through `pnpm test:affected`,
  >   which runs the whole suite for a diff under firmware/) passes, and
  >   `firmware/scripts/check-host.sh` passes with the new step and the tests
  >   of AC-3 under `ctest`; both outputs are in the implementation's final
  >   message. CI runs `check-host.sh` in the `firmware-host` job, part of the
  >   required `test` check; `pnpm test` does not run it.

- `specs/348-backend-widget-reports/spec.md`, section 6, lines 417 to 420:
  the bullet

  > `pnpm test` passes: `tools/schema-types/test/schema-types.test.ts` with
  > the new schemas, fixtures and count, the web checks with the regenerated
  > types, and the firmware host build with the new fixtures in the index
  > (CI's `test` check).

  becomes two bullets:

  > - `pnpm test` passes: `tools/schema-types/test/schema-types.test.ts`
  >   with the new schemas, fixtures and count, and the web checks with the
  >   regenerated types (CI's `test` check).
  > - `firmware/scripts/check-host.sh` passes: the firmware host build with
  >   the new fixtures in the index. CI runs it in the `firmware-host` job,
  >   part of the required `test` check; `pnpm test` does not run it.

- `specs/349-backend-assets/spec.md`, section 6, lines 582 to 584: the
  bullet

  > `pnpm test` checks the schemas, the fixtures and the generated TypeScript
  > (AC-20) and runs the firmware's generator test and host tests with the
  > new fixtures in the index (AC-4).

  becomes two bullets:

  > - `pnpm test` checks the schemas, the fixtures and the generated
  >   TypeScript (AC-20).
  > - `firmware/scripts/check-host.sh` runs the firmware's generator test and
  >   host tests with the new fixtures in the index (AC-4). CI runs it in the
  >   `firmware-host` job, part of the required `test` check; `pnpm test`
  >   runs none of these.

- `specs/413-python-bytecode-git-ignored/spec.md`, section 1, lines 37 and
  38: the words ``so `pnpm test` itself writes no bytecode.`` become ``so
  `firmware/scripts/check-host.sh` itself writes no bytecode.``; the rest of
  the bullet stays.

## 4. Interfaces and files

No code, schema, test, workflow or prompt changes, and no sensitive path. The
implementation PR edits these files, at the passages section 3 lists:

- `specs/233-backend-board-time/spec.md`
- `specs/247-firmware-board-time/spec.md`
- `specs/287-host-build-generators-run-once/spec.md`
- `specs/348-backend-widget-reports/spec.md`
- `specs/349-backend-assets/spec.md`
- `specs/413-python-bytecode-git-ignored/spec.md`

The tests: a search of the `*.test.*` files of `tools/`, `web/`, `backend/`
and `firmware/` for these six specs' numbers finds tests of their criteria
(`tools/hil/test/time.test.ts`, `tools/hil/test/cli.test.ts`,
`tools/hil/test/portal.test.ts`, `tools/schema-types/test/builtin-manifests.test.ts`,
`tools/test-affected/test/bytecode-ignored.test.ts`), and none reads the
passages this spec changes, so no test changes. The design-tree and spec
checks that `pnpm test:docs` runs read every spec's form, which the
replacements keep.

## 5. Verification

- The implementation PR's diff is documentation only (every path is a
  `spec.md` under `specs/`), so CI's required `test` check runs
  `pnpm test:docs` on it, which carries AC-4.
- The review reads the six files at the head against section 3's
  replacements (AC-1, AC-2), and the list of changed files and the diff
  against AC-3: six files, the listed passages only, no mark added.

## 6. Open decisions

None.
