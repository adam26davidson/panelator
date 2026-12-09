# 148. A result's `spec_path` is a path the issue's `Spec:` line parser accepts

Status: written 2026-12-06 from the delivery-system design for issue #319;
specs derived from that design need no maintainer approval (design section 11).
Marks no earlier spec: spec 071 AC-2 already says a `spec_path` outside
`specs/NNN-<slug>/spec.md` "is refused earlier by the result's schema", and
this spec makes the schemas hold to the `<slug>` the line parser reads.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-21 (the spec stage's
result and the issue's `Spec:` line);
[029-design-stage](../029-design-stage/spec.md) AC-2 (the design result's
`spec_path`);
[071-spec-pr-moves-its-spec](../071-spec-pr-moves-its-spec/spec.md) AC-2
(the move checks, and the schema refusing a path outside
`specs/NNN-<slug>/spec.md`), AC-4 (the scheduler rewrites the line) and
AC-5 (the fix result's optional `spec_path`).

## 1. Goal

Every `spec_path` a stage result may carry is one that
`specPathFromIssueBody` reads back from a `Spec:` line, so the line the
scheduler writes (appended for a new spec, rewritten for a move) always
links the issue to its spec. The rule is written once for the three result
schemas, and a test holds it equal to the line parser's.

### What is wrong today

Checked on `main` at commit de61c9e:

- `schemas/scheduler/spec-result.json` line 20,
  `schemas/scheduler/design-result.json` line 20 and
  `schemas/scheduler/fix-result.json` line 15 each give `spec_path` the
  pattern `^specs/[0-9]{3}-[a-z0-9-]+/spec\.md$`: the slug may start with
  `-`.
- `tools/scheduler/src/spec/link.ts` line 1, `SPEC_LINE`, is
  `/^Spec:\s*(specs\/\d{3}-[a-z0-9][a-z0-9-]*\/spec\.md)\s*$/m`: the slug
  must start with `[a-z0-9]`. `specPathFromIssueBody` and `withSpecPath`
  both use it.
- `specMoveReason` (`tools/scheduler/src/chain/driver.ts`, spec 071 AC-2)
  checks the track, the old and new directories, the number and the
  holders, not the slug.

So a spec result moving the spec to `specs/031--x/spec.md` passes the schema
and `specMoveReason`; `moveSpecLine` writes `Spec: specs/031--x/spec.md`,
which `specPathFromIssueBody` returns `null` for. The issue has lost its
link: the next spec-track scope check reports that the issue body has no
`Spec:` line, and the next spec run, finding none, appends a second line.
The same holds for a first spec with no line: the scheduler appends
`Spec: specs/148--x/spec.md`, which it then cannot read. (`withSpecPath`
cannot rewrite such a line either, since `SPEC_LINE` does not match it.)

### The fix

*(agent's call)* One schema file, `schemas/scheduler/spec-path.json`, holds
the `spec_path` pattern with the slug `[a-z0-9][a-z0-9-]*`; the three result
schemas refer to it with `$ref`, as they already refer to `question.json`
and `finding.json`. `link.ts` exports the same path pattern as a string and
builds `SPEC_LINE` from it, and a test asserts the schema's pattern is that
string anchored with `^` and `$`. Two definitions remain, one JSON and one
TypeScript, because the schemas are data and `link.ts` loads no files; the
test makes them one rule. The alternative of `link.ts` reading the schema
file at load time would make a pure string function depend on the
repository layout, for no gain over the test.

## 2. Out of scope

- `specMoveReason`, `moveSpecLine` and `withSpecPath`: unchanged. With the
  schemas fixed, a result naming a path the line parser rejects fails as
  `result: invalid` before any of them runs.
- `SPEC_LINE`'s behaviour: the paths it accepts and the lines it matches are
  unchanged; only its construction changes (AC-2).
- `schemas/scheduler/stage-input.json`'s `spec_path` (a plain string the
  scheduler writes from the issue's line), `childSlugOfPath` in
  `tools/scheduler/src/spec/parse.ts`, the planned-child `SLUG` of
  `tools/scheduler/src/gates/design-tree.ts`, and the number check the spec
  stage's result gets when the issue has no line: unchanged.
- Spec numbers of other than three digits: both rules require exactly three
  today, and this spec keeps that.
- Changing the sensitive-path list, the security review criteria or
  instructions, or what routes a sensitive diff to the security review.

## 3. Acceptance criteria

- AC-1. Amended by [187-one-schema-registry-from-the-directory](../187-one-schema-registry-from-the-directory/spec.md) AC-1: `validate.ts` registers `spec-path` because `spec-path.json` is in the schema directory, not through `SchemaName` and `NAMES`. **One schema for the path.** Given the change, when
  `schemas/scheduler/spec-path.json` is read, then it is a JSON Schema
  (draft 2020-12, `$id` `spec-path.json`) of `type: string` with
  `pattern` `^specs/[0-9]{3}-[a-z0-9][a-z0-9-]*/spec\.md$` and a
  `description` naming spec 148 and `SPEC_LINE`. The `spec_path` property
  of `spec-result.json`, `design-result.json` and `fix-result.json` is
  `{ "$ref": "spec-path.json" }` (fix-result keeps its existing
  `description` beside the `$ref`), and no file under `schemas/scheduler/`
  other than `spec-path.json` contains the text `specs/[0-9]{3}`.
  `tools/scheduler/src/schema/validate.ts` registers `spec-path` in
  `SchemaName` and `NAMES`, so `validate("spec-path", p)` works and the
  three result schemas resolve the reference.
- AC-2. **The line parser uses the same pattern.** Given
  `tools/scheduler/src/spec/link.ts` after the change, then it exports
  `SPEC_PATH_PATTERN`, the string `specs/[0-9]{3}-[a-z0-9][a-z0-9-]*/spec\.md`
  (in TypeScript source, `"specs/[0-9]{3}-[a-z0-9][a-z0-9-]*/spec\\.md"`),
  and `SPEC_LINE` is
  `new RegExp(`^Spec:\\s*(${SPEC_PATH_PATTERN})\\s*$`, "m")`. When the
  existing `specPathFromIssueBody` tests in
  `tools/scheduler/test/spec.test.ts` run, then they pass unchanged.
- AC-3. **A test holds the two rules equal.** Given
  `tools/scheduler/test/spec.test.ts`, when a new test titled with spec 148
  AC-3 runs, then it asserts that the `pattern` read from
  `schemas/scheduler/spec-path.json` equals `` `^${SPEC_PATH_PATTERN}$` ``,
  and that for each of `specs/148-x/spec.md`, `specs/148-0x/spec.md`,
  `specs/148-a-b-/spec.md`, `specs/148--x/spec.md`, `specs/148-/spec.md`,
  `specs/148-X/spec.md`, `specs/14-x/spec.md` and
  `specs/148-x/other.md`, `validate("spec-path", p).ok` equals
  `specPathFromIssueBody(`Spec: ${p}`) === p` (the first three are accepted
  by both, the rest by neither).
- AC-4. **A slug starting with `-` is refused by every result schema.**
  Given `tools/scheduler/test/schema.test.ts`, when a new test titled with
  spec 148 AC-4 runs, then a `revised` spec result, a `designed` design
  result and a fix result with `head_sha`, each otherwise valid, are valid
  with `spec_path` `specs/031-x/spec.md` and invalid with
  `specs/031--x/spec.md`, and each invalid result's errors include one at
  `/spec_path` whose text contains `pattern`. Before the change the three
  `specs/031--x/spec.md` cases are valid, so the test fails on `main`.
- AC-5. **A move to such a path fails without touching the issue.** Given
  the spec-stage driver tests in `tools/scheduler/test/driver-1.test.ts`
  (the `specRun` helper beside the "spec_path leaves specs/" test), when a
  new test titled with spec 148 AC-5 runs a `revised` result whose
  `spec_path` is `specs/010--thing/spec.md`, then the claim is at stage
  `spec`, attempt 2, its history holds `spec attempt 1 failed: result:
  invalid`, the run's `outcome.json` `resultErrors` match
  `/spec_path.*pattern/`, and no `PATCH` of the issue was made, so the
  issue's `Spec:` line is neither rewritten nor appended.

## 4. Interfaces and files

- `schemas/scheduler/spec-path.json`: new (AC-1).
- `schemas/scheduler/spec-result.json`, `design-result.json`,
  `fix-result.json`: `spec_path` becomes a `$ref` (AC-1).
- `tools/scheduler/src/schema/validate.ts`: `spec-path` added to
  `SchemaName` and `NAMES` (AC-1).
- `tools/scheduler/src/spec/link.ts`: `SPEC_PATH_PATTERN` exported,
  `SPEC_LINE` built from it (AC-2).
- `tools/scheduler/test/spec.test.ts` (AC-3),
  `tools/scheduler/test/schema.test.ts` (AC-4),
  `tools/scheduler/test/driver-1.test.ts` (AC-5).

The four paths under `tools/scheduler/` are on the sensitive-path list
(`agents/sensitive-paths.txt` lists `tools/scheduler/`), so the
implementation PR gets the security review; `schemas/` is not on the list.
The change touches no sensitive-path list, review criteria or routing.

## 5. Verification

`pnpm test` from the repository root passes, including the new tests of
AC-3, AC-4 and AC-5 and the existing `schema.test.ts`, `spec.test.ts` and
`driver-1.test.ts` tests (among them spec 071 AC-5's "fix-result accepts an
optional spec_path" test and the "spec_path leaves specs/" driver test,
whose `/spec_path.*pattern/` match still holds through the `$ref`). AC-4's
three invalid cases fail on `main` before the change.

## 6. Open decisions

None.
