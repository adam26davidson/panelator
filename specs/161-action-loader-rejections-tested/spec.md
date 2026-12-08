# 161. `loadActionLevels` and `registryActionsCheck` have a direct test of each rejection

Status: written 2026-12-07 from the delivery-system design for issue #344;
specs derived from that design need no maintainer approval (design section 11).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.2 (direct actions: each action kind has a level, and level 2 is
refused) and section 10 ("Small work skips layers": a tooling spec hangs
directly off a top design);
[008-agent-registry](../008-agent-registry/spec.md) AC-8 (`agents/actions.yaml`
lists every kind with `level` `1` or `2` and a description; a kind in the file
with no code, or code with no entry, fails loading);
[088-scheduler-bin-exit-78-test](../088-scheduler-bin-exit-78-test/spec.md)
AC-2 (its `actions.yaml` case takes its breakage "from a rejection that the
direct test of that loader already asserts"). This spec changes neither spec's
text: it adds the direct test both assumed.

## 1. Goal

Each way `loadActionLevels` and `registryActionsCheck`
(`tools/scheduler/src/actions/index.ts`) refuse an `actions.yaml` has a direct
unit test that asserts the refusal and its message. These two loaders decide
which action kinds exist and at which level, and so which requests
`applyAction` refuses as `unknown action kind` or `level 2`; a silent
loosening of either would let a malformed or level-less kind load.

### What is missing today

The loaders' only tests load the repository's own `agents/actions.yaml`
(`actions.test.ts`, `credentials.test.ts`, `sweep.test.ts`), which passes every
check. No test makes either loader throw. `bin.test.ts` (spec 088 AC-2) breaks
`actions.yaml` to `[]` and asserts the fragment `actions.yaml: expected action
map` in the service's `config-error` reason, which shows the service stops but
rests on a message no unit test pins; the other two messages,
`<name>: invalid action definition` and `action <name> has no matching
code/entry`, are asserted nowhere.

### The fix

Tests only. The loaders already refuse every case below (each checked by hand
against today's code while writing this spec); the tests pin that behaviour
and its messages. *(agent's call)* The tests write their fixtures to a
temporary directory rather than adding fixture files under `agents/` or
`tools/scheduler/test/`, as the other loader tests in this package do, so no
broken `actions.yaml` lies in the tree for another loader or a reader to pick
up.

## 2. Out of scope

- Any change to `loadActionLevels`, `registryActionsCheck`, `KINDS`,
  `agents/actions.yaml` or the bin. In particular, the loader accepts a
  description that is truthy but not a string (for example `description: 5`);
  whether to refuse it is a code change the issue does not ask for and is
  reported separately rather than decided here.
- A file that is not valid YAML: `yaml`'s `parse` throws its own error before
  the loader's checks run, and the issue does not list it.
- `bin.test.ts` (spec 088): unchanged; its `actions.yaml` case keeps passing
  and now rests on AC-1's assertion.
- The callers that load the repository's file (`bin/scheduler.ts`,
  `standing/run.ts`, `service/sweep.ts`) and their tests: unchanged.

## 3. Acceptance criteria

In each criterion, *the file* is an `actions.yaml` written by the test under a
fresh `mkdtemp` directory, `<path>` is that file's full path, and *a valid
entry* is `{ level: 1, description: "A kind." }`. "Rejects with `M`" means the
call throws an `Error` whose `message` equals `M` exactly.

- AC-1. **A file that is not a map is rejected.** Given the file's content is
  each of: empty (no bytes), `[]`, `- a`, `5`, `just text`, and `null`, when
  `loadActionLevels(<path>)` runs, then it rejects with
  `<path>: expected action map`.
- AC-2. **An entry with a bad level is rejected.** Given the file is a map
  whose only entry `k` is a valid entry with `level` replaced by each of: `0`,
  `3`, `"1"` (a string), `1.5`, `null`, and with `level` absent, when
  `loadActionLevels(<path>)` runs, then it rejects with
  `<path>: k: invalid action definition`.
- AC-3. **An entry with a missing or empty description is rejected.** Given
  the file is a map whose only entry `k` is `{ level: 1 }`, and in a second
  case `{ level: 1, description: "" }`, when `loadActionLevels(<path>)` runs,
  then it rejects with `<path>: k: invalid action definition`.
- AC-4. **An entry with an extra key is rejected.** Given the file is a map
  whose only entry `k` is a valid entry plus `extra: 1`, when
  `loadActionLevels(<path>)` runs, then it rejects with
  `<path>: k: invalid action definition`.
- AC-5. **An entry that is not a mapping is rejected.** Given the file is a
  map whose only entry `k` has the value `null` (the line `k:`), and in a
  second case the string `level 1`, when `loadActionLevels(<path>)` runs, then
  it rejects with `<path>: k: invalid action definition`.
- AC-6. **The bad entry is named, not the first one.** Given the file is a map
  with a valid entry `a` followed by an entry `b` with `level: 3`, when
  `loadActionLevels(<path>)` runs, then it rejects with
  `<path>: b: invalid action definition`.
- AC-7. **Valid levels load.** Given the file is a map with entry `one` a
  valid entry and entry `two` a valid entry with `level: 2`, when
  `loadActionLevels(<path>)` runs, then it returns exactly
  `{ one: 1, two: 2 }` (the positive control for AC-2 to AC-6, so a fixture
  error cannot make them pass).
- AC-8. **A file entry with no code is rejected.** Given the file holds a
  valid entry for every key of `KINDS`, plus a valid entry
  `no_such_kind`, when `registryActionsCheck(<path>)` runs, then it rejects
  with `<path>: action no_such_kind has no matching code/entry`.
- AC-9. **A kind in code with no file entry is rejected.** Given the file
  holds a valid entry for every key of `KINDS` except one, `K` (the test picks
  `undo`, which is in `KINDS` and in spec 008 AC-8's list), when
  `registryActionsCheck(<path>)` runs, then it rejects with
  `<path>: action undo has no matching code/entry`.
- AC-10. **`registryActionsCheck` passes the level loader's rejections
  through.** Given the file holds a valid entry for every key of `KINDS`, with
  the `undo` entry's `level` set to `3`, when `registryActionsCheck(<path>)`
  runs, then it rejects with `<path>: undo: invalid action definition`. Given
  the file holds a valid entry for every key of `KINDS` and nothing else, then
  it returns exactly the keys of `KINDS` in some order.
- AC-11. **Each test bites.** With the fixtures of AC-1 to AC-10, each of
  these edits to `tools/scheduler/src/actions/index.ts` makes at least one of
  the new tests fail (checked by hand by the implementer, reverted before
  commit, and reported in the PR description):
  - the `!file||typeof file!=='object'||Array.isArray(file)` guard removed
    (AC-1);
  - `![1,2].includes(d.level)` removed from the entry check (AC-2);
  - `!d.description` removed (AC-3);
  - the extra-key test `Object.keys(d).some(...)` removed (AC-4);
  - the `!names.includes(name)` half of the registry check removed (AC-9) and,
    separately, the `!Object.hasOwn(KINDS,name)` half removed (AC-8).

## 4. Interfaces and files

- `tools/scheduler/test/actions.test.ts`: a `describe("action loaders reject
  malformed actions.yaml (spec 161)")` block holding the tests of AC-1 to
  AC-10, parameterised with `it.each` where a criterion lists several inputs.
  A small helper writes a given YAML text (or, for AC-8 to AC-10, an object
  built from `Object.keys(KINDS)` and serialised with `yaml`'s `stringify`) to
  `<mkdtemp dir>/actions.yaml` and returns the path. Assertions use
  `expect(() => ...).toThrow(new Error(...))` or compare `message` with
  `toBe`, so the message is matched exactly, not as a fragment. The existing
  tests in the file are unchanged.
- No other file changes. No change to `tools/scheduler/src/`, `bin/`,
  `agents/`, `schemas/` or `bin.test.ts`.

`tools/scheduler/` is a sensitive path (`agents/sensitive-paths.txt`), so the
security review runs on the implementation PR as spec 006 AC-9 says.

## 5. Verification

- `pnpm test` from the repository root passes with the new tests, and
  `pnpm -F @panelator/scheduler typecheck` is clean.
- A grep of `tools/scheduler/test` for `expected action map`, `invalid action
  definition` and `has no matching code/entry` matches `actions.test.ts` for
  each of the three (and `bin.test.ts` for the first, as before).
- The PR description lists the mutations of AC-11 and the test that failed for
  each.

## 6. Open decisions

None.
