# 144. Spec 030 AC-2, spec 069's record of its marks and spec 068 AC-1 say that `scheduler` is a `used_by` only for a `wrapper: none` entry

Status: written 2026-12-06 from the delivery-system design for issue #305;
specs derived from that design need no maintainer approval (design section 11).
Marks three units, each as section 4 records:
[030-beyond-github](../030-beyond-github/spec.md) AC-2 (amended: its
loading rule accepts `scheduler` as a `used_by` of a `wrapper: none` entry,
as spec 069 AC-8 decided);
[069-github-app-key-check-signs-with-the-stored-key](../069-github-app-key-check-signs-with-the-stored-key/spec.md)
section 4 (amended: its record of the marks on spec 030 AC-2 leaves that
clause out); and
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-1 (amended: the reason its `used_by` does not name the scheduler's own
use of the profile). All three specs are built (issues #39, #131 and #130
are closed, spec 030's catalogue loader having been built by spec 069) and
the code already does what the amended text says, so each mark is the plain
one.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Credentials") and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design);
[ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md) and
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
AC-5 (the spec PR marks the earlier text it amends);
[069-github-app-key-check-signs-with-the-stored-key](../069-github-app-key-check-signs-with-the-stored-key/spec.md)
AC-8 (the rule, an *(agent's call)* there) and section 4;
[030-beyond-github](../030-beyond-github/spec.md) AC-2;
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-1.

## 1. Goal

A reader of spec 030 AC-2 and the marks on it learns that `scheduler` is a
valid `used_by` for a `wrapper: none` entry the scheduler uses itself, and
for no other entry, and a reader of spec 068 AC-1 learns why the `aws-sso`
entry's `used_by` does not name the scheduler. Today both texts leave the
rule out or seem to contradict it; the loader and the repository catalogue
already follow it. Only spec text changes, plus one test assertion that
pins the rule's reason.

### What is wrong today

Read on `main` at c00278f:

1. **Spec 030 AC-2's marks leave the rule out.** AC-2's loading rule says
   "a `used_by` naming a profile or agent that does not exist, then loading
   fails". Spec 069 AC-8 widened it: "`scheduler` is a valid `used_by` for a
   `wrapper: none` entry the scheduler uses itself *(agent's call)*". The
   mark spec 069 put on AC-2 (its AC-1 mark) names only the `check` form of
   a `wrapper: none` entry and the two entries' probes. A spec stage reading
   spec 030 AC-2 and its marks (for example for issue #257) reads an entry
   with `used_by: [scheduler]` as one that fails loading, yet four of the
   repository catalogue's five entries (`github-app-key`, `telegram-bot`,
   `claude-login`, `console-github-oauth`) carry exactly that.
2. **Spec 069's own record of its marks leaves it out too.** Spec 069's
   status line says it amends spec 030 AC-2 for "the `check` field of a
   `wrapper: none` entry and the `github-app-key` entry's check", "each
   marked as section 4 records", and section 4 records the one AC-2 mark
   above. Neither says AC-8 also amended AC-2's `used_by` rule.
3. **Spec 068 AC-1's reason reads as contradicting spec 069 AC-8.** Its
   parenthesis says the scheduler's own identity checks, pulls and
   `aws_scale` applications "are not a profile or agent the field can
   name". The conclusion holds for `aws-sso`, but the stated reason reads as
   if `used_by` could never name the scheduler. The reason that holds is
   spec 069 AC-8's: `scheduler` is a valid `used_by` only for a
   `wrapper: none` entry, and `aws-sso` has a wrapper (`aws`, `AWS_PROFILE`).
4. **The test does not tell the two rejections apart.** The loader
   (`tools/scheduler/src/credentials/catalogue.ts`, the `used_by` loop of
   `loadCatalogue`) fails a wrapped entry naming `scheduler` with "used_by
   scheduler is only for a wrapper: none entry", and any other unknown name
   with "used_by names <u>, which is no profile or standing agent". The
   case "scheduler on a wrapped entry" in
   `tools/scheduler/test/credentials.test.ts` expects
   `/aws-sso: .*scheduler/`, which the second message also matches, so the
   test would pass if the `scheduler` rule were dropped and `scheduler`
   rejected as an unknown name on every entry (the repository file's load
   would then fail, but no case would say why).

### The fix

Spec 030 AC-2, spec 069 section 4 and spec 068 AC-1 each carry an
`Amended by` mark pointing here (section 4), and this spec states the
amended reading (AC-1 to AC-3). Spec 069's status line is not edited: a
mark goes on a criterion, a titled paragraph or a section (spec 039 AC-5),
and the status line sends its reader to section 4, which carries the mark.
The implementation PR tightens the one test assertion (AC-4). The loader,
the catalogue and the schemas are unchanged.

## 2. Out of scope

- The rule itself: spec 069 AC-8 decided it and the loader enforces it;
  this spec records it where readers look, and changes nothing about which
  entries load.
- Every other part of spec 030 AC-2 (the fields, the initial entries, the
  `aws` provider rule, the profile field), of spec 069 section 4 (its marks
  on spec 030 AC-4 and AC-16 and its list of what is not amended) and of
  spec 068 AC-1 (the `aws-sso` entry's fields).
- Spec 069's status line, for the reason section 1 gives.
- Any change under `tools/scheduler/src/`, `agents/`, `schemas/` or
  `.github/`, and any change to the sensitive-path list, the security
  review criteria or instructions, or what routes a sensitive diff to the
  security review.

## 3. Acceptance criteria

- AC-1. **Spec 030 AC-2's loading rule, as amended.** Spec 030 AC-2's
  loading rule reads, with spec 069 AC-8's clause: given an entry with an
  unknown key, a missing required key, a `wrapper` command already wrapped
  by another entry, or a `used_by` naming something other than an existing
  stage profile, an existing standing agent, or `scheduler` on a
  `wrapper: none` entry, then loading fails as spec 008 AC-1 does. Given a
  `wrapper: none` entry the scheduler itself reads (as it reads
  `github-app-key` to mint `token.json`), then `used_by: [scheduler]` is
  valid; given an entry with a wrapper, then `scheduler` in its `used_by`
  fails loading, because a wrapped entry's `used_by` names who is given its
  shim, and the scheduler is given none. Given the
  repository catalogue on `main`, then it loads under this rule as it does
  today.
- AC-2. **Spec 069 section 4's record, as amended.** Spec 069 section 4's
  record of its marks on spec 030 AC-2 reads with the clause of AC-1 added:
  spec 069 amended spec 030 AC-2 both in the `check` field of a
  `wrapper: none` entry (its AC-1 mark, as recorded) and in the `used_by`
  rule (its AC-8, carried on spec 030 AC-2 by this spec's mark).
- AC-3. **Spec 068 AC-1's reason, as amended.** Spec 068 AC-1's
  parenthesis on `used_by: [infra-health]` reads: the scheduler's own
  identity checks, pulls and `aws_scale` applications use the profile
  directly through `src/aws/cli.ts` (spec 022 AC-1) and are not named in the
  field, because `scheduler` is a valid `used_by` only for a `wrapper: none`
  entry (spec 069 AC-8, AC-1 here) and `aws-sso` has a wrapper. The entry
  is unchanged: given the repository catalogue on `main`, then `aws-sso`'s
  `used_by` is `[infra-health]`.
- AC-4. **The test says why a wrapped entry may not name `scheduler`.**
  Given the case "scheduler on a wrapped entry" of the catalogue's
  `it.each` in `tools/scheduler/test/credentials.test.ts`, then its
  expected error matches
  `/aws-sso: used_by scheduler is only for a wrapper: none entry/` (the
  loader's message, after the `<path>: <name>: ` prefix), not
  `/aws-sso: .*scheduler/`, so the case fails if the loader rejected
  `scheduler` as an unknown name instead. The test's name and every other
  case are unchanged.
- AC-5. **Nothing else changes, and the suite passes.** Given the
  implementation PR's diff, then it touches only
  `tools/scheduler/test/credentials.test.ts`, and in it only the expected
  pattern of AC-4. When `pnpm test` runs from the repository root, then it
  passes.

## 4. Marks on earlier specs

Each is prepended to the unit named, as spec 039 AC-5 says; the earlier
text stays. They are made in this spec PR; in the marked files the names
`used_by`, `scheduler`, `wrapper: none` and `aws-sso` are code spans, which
this list drops to quote each mark whole.

- Spec 030 AC-2, after its existing marks and before its bold title:
  `Amended by [144-scheduler-used-by-in-the-marks](../144-scheduler-used-by-in-the-marks/spec.md)
  AC-1: a used_by may also name scheduler, for a wrapper: none entry the
  scheduler uses itself and for no other entry (spec 069 AC-8).`
- Spec 069 section 4, as a block quote under its heading:
  `Amended by [144-scheduler-used-by-in-the-marks](../144-scheduler-used-by-in-the-marks/spec.md)
  AC-2: spec 069 also amended spec 030 AC-2's used_by rule (AC-8: scheduler
  is a valid used_by for a wrapper: none entry the scheduler uses itself),
  which spec 144 marks on spec 030 AC-2.`
- Spec 068 AC-1, before its bold title:
  `Amended by [144-scheduler-used-by-in-the-marks](../144-scheduler-used-by-in-the-marks/spec.md)
  AC-3: the field does not name the scheduler's own use of the profile
  because scheduler is a valid used_by only for a wrapper: none entry (spec
  069 AC-8), and aws-sso has a wrapper.`

The marks are plain: spec 030's loader rule was built by spec 069 (issue
#131, closed; issue #39 closed), spec 068 is built (issue #130, closed), and
the code already does what each mark says.

## 5. Interfaces and files

- `specs/030-beyond-github/spec.md`, `specs/069-github-app-key-check-signs-with-the-stored-key/spec.md`,
  `specs/068-beyond-github-aws-and-events/spec.md`: the marks of section 4
  (this spec PR).
- `docs/delivery-system-design.md`: this spec's bullet under `## Children`
  (this spec PR).
- `tools/scheduler/test/credentials.test.ts`: the expected pattern of AC-4
  (implementation PR). The file is under `tools/scheduler/`, a path in
  `agents/sensitive-paths.txt`, so the implementation PR is a sensitive
  diff and gets the security review; the change is one regular expression
  in a test, and no code under `tools/scheduler/src/`, no schema and no
  prompt changes.

This spec plans no change to the charter, to a protected maintainer
decision, to the sensitive-path list, to the security review criteria or
instructions, or to what decides that a sensitive diff gets the security
review, that both reviews must approve, or that a sensitive path must be
listed in the spec.

## 6. Verification

- `pnpm test` from the repository root passes, with the catalogue's
  `it.each` among the tests run (AC-4, AC-5).
- By hand, once, before the PR: in `loadCatalogue`, drop the
  `if (u === "scheduler")` branch so that `scheduler` falls to the unknown
  name check, and see the AC-4 case fail (as well as the repository file's
  load); then restore it.
- `git diff main --stat` lists `tools/scheduler/test/credentials.test.ts`
  and no other file (AC-5).

## 7. Open decisions

None.
