# 565. Spec 428 AC-8: which serialised artefacts may carry a date

Status: written 2026-12-27 for issue #1758. Amends
[spec 428](../428-hardware-action-reminders/spec.md) AC-8, which carries its
mark; spec 428 is built (issue #1198 is closed).
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
section 4 (what may leave the register);
[spec 428](../428-hardware-action-reminders/spec.md) AC-2, AC-8 and AC-9;
[spec 427](../427-hardware-order-register/spec.md) AC-11 and AC-14;
[spec 563](../563-order-register-readings/spec.md) AC-2;
[spec 425](../425-hardware-evidence-summary/spec.md) (the summary's
`generated_at`, `prototype` and `host_observation` sections).

## 1. Goal

Two criteria of spec 428 cannot both hold for a register whose current
attempt has a dated observation:

- **AC-8** says that when the version 3 projection, the summary, the plan and
  the command's two streams are serialised, none contains "a date other than
  the plan's `day`".
- **AC-2** says `projectRegisterV3` returns what `projectRegister` returns,
  except for `actions` and `order.issues`. `projectRegister` carries
  `order.current.observed_on`, the day of the current attempt's latest kept
  observation or evidence entry (spec 427 AC-11; spec 563 AC-2 states its
  form). That is a register day, and usually not the plan's `day`.
  `tools/hardware-check/src/order-register.ts` sets it
  (`observed_on: latest.get(currentId)?.text ?? null`).

The fixture `canaryRegister()` in `tools/hardware-check/test/fixtures/reminders.ts`
shows the conflict. Its attempt `try-1` has an observation on `2026-12-20`, so
its version 3 projection serialises `"observed_on":"2026-12-20"`, and the tests'
plan day is `2026-12-24`. The summary breaks the literal rule too, though not
through the register. Its `generated_at` is the instant `now` (spec 425), and
its `prototype` and `host_observation` sections may carry the record's
`checked_on` and the host's `observed_at`. None of these comes from the
register.

AC-8 is there so that no register date leaves through what the reminder
step sends or keeps. The projection stays in memory: the command prints only
the plan (spec 428 AC-9). The summary ages the observed day into `age_days`
and `freshness` and does not carry it. On `main` the tests already apply the
date rule only to the command's streams
(`tools/hardware-check/test/action-reminders.test.ts`, "AC-8 the command's
streams") and to the plan (`tools/hardware-check/test/reminder-plan.test.ts`,
"AC-8 the plan holds nothing of the register"). So main already does what AC-8
is for. Only the list of artefacts the date rule names is wrong.

This spec narrows AC-8's date rule to say what the rule is for and what main
does:

- the plan and the two streams carry no date but the plan's `day`;
- the summary's register sections carry no date;
- the projection carries no date but `order.current.observed_on`.

It also adds the projection's and the summary's date assertions, which main's
tests do not yet make. No code changes.

## 2. Out of scope

- Every other clause of spec 428 AC-8: the canaries, the keys of the register,
  the registers that are not valid YAML, of another schema or version, missing
  or unreadable, and the bound of `MAX_PLAN_BYTES`. They stand as written.
- How "a key of the register" is read: the tests read it as the keys the
  projection does not read (see the findings of this spec's run).
- Spec 430 AC-14, which has the same slip for its own projection. It is a
  separate follow-up filed with this issue.
- Any change to `projectRegister`, `projectRegisterV3`, `summarizeV3`,
  `planReminders` or `runActionReminders`, and to the summary's or the plan's
  shape or versions.

## 3. Acceptance criteria

AC-1. **The date rule of spec 428 AC-8.** Given the fictional registers of spec
428 AC-8 (the registers of spec 427 AC-14, with its canaries also as every
action's `due_on`, `attempt`, `reminder`, `next`, `resolution` and `id`, as
extra keys of an action and in the directory's name), and the same for a
register that is not valid YAML, of another schema or version, missing or
unreadable, when each artefact is serialised with `JSON.stringify`, then a
date (a match of `\d{4}-\d{2}-\d{2}`) appears only as follows:
- *the plan and the command's two streams* contain no date other than the
  plan's `day`;
- *the summary's register sections* (`actions`, `units` and `order`) contain
  no date. Spec 425 takes the summary's `generated_at`, `prototype` and
  `host_observation` from `now`, the record and the host observations, not
  from the register, and this rule does not cover them;
- *the version 3 projection* contains no date other than
  `order.current.observed_on`. That value is the day spec 427 AC-11 and spec
  563 AC-2 give it: a register day of ten characters, or `null`. It is the only
  date in the projection, so a projection with no current attempt, or whose
  `observed_on` is `null`, or that is not `ok`, contains no date.

Spec 428 AC-8's other clauses (no canary, no key of the register, and the
bound of `MAX_PLAN_BYTES`) apply to all four artefacts as they did. No source
file changes.

AC-2. **The projection's and the summary's part, held by a test.** The `describe`
block "AC-8 sensitive input" of
`tools/hardware-check/test/evidence-summary-v3.test.ts` holds, for every
register source its existing test lists (the canary register, the registers
not valid YAML, of another schema, of version 2, the empty and the missing
directory, and the canary-named directories):
- *The projection.* A new test serialises `projectRegisterV3(src, recordFor(),
  NOW, RULE)` and asserts that:
  - it contains no canary of `REGISTER_CANARIES` and no `safeCanary` of one;
  - it does not contain `panelator-test-hwcheck`;
  - it does not match `/"next"|resolution|extra\d|"id"|due_on/`;
  - its list of `\d{4}-\d{2}-\d{2}` matches equals `[observed]` when the
    projection is `ok` and its `order.current` has a non-null `observed_on`
    (`observed` is that value), and is empty otherwise.

  For the canary register the test also asserts that `observed` is
  `2026-12-20`, the fixture's observation day, which is not the plan's day of
  the reminder tests. This pins the case that made the issue.
- *The summary.* The existing test "holds no canary, no date and no key for
  hostile or unreadable registers" also asserts that
  `JSON.stringify([s.actions, s.units, s.order])` has no match of
  `\d{4}-\d{2}-\d{2}`.

The two existing AC-8 tests of the plan and of the command's streams stay as
they are.

## 4. Interfaces and files

- `tools/hardware-check/test/evidence-summary-v3.test.ts`: gains the
  projection's test and the summary's assertion of AC-2. This is the only file
  the implementation changes.

This spec's own pull request writes the mark on AC-8 of
specs/428-hardware-action-reminders/spec.md and this spec's bullet in the
`## Children` section of docs/designs/hardware-lifecycle.md. The
implementation changes neither. No source file changes, and no fixture or
helper changes: the test uses the fixtures and helpers that the file already
imports (tools/hardware-check/test/fixtures/registers.ts and
tools/hardware-check/test/fixtures/reminders.ts). Searched for tests that
pin spec 428 AC-8: they are the three AC-8 blocks of
tools/hardware-check/test/evidence-summary-v3.test.ts,
tools/hardware-check/test/reminder-plan.test.ts and
tools/hardware-check/test/action-reminders.test.ts. The amendment makes none
of their assertions false: the plan's and the streams' tests already assert
the narrowed rule, and only the first file gains assertions. No path this spec
names is sensitive. The spec adds, moves and reclassifies no persistent data
store.

## 5. Verification

- `pnpm test` runs `tools/hardware-check/test/evidence-summary-v3.test.ts`, and
  CI's required `test` check carries it. The tests of AC-2 pass on the tree
  the implementation leaves. They pass on `main`'s code as it is, because AC-1
  describes what main does. The spec stage ran the same assertions once in a
  throwaway test file on `main` and they passed: the canary register projects
  exactly `["2026-12-20"]`, every other source projects no date, and the
  register sections of every summary carry no date.
- The review checks, by reading the list of changed files it is handed, that
  the implementation pull request changes only
  `tools/hardware-check/test/evidence-summary-v3.test.ts`. It also checks, by
  reading that file, that the new test lists the same sources as the existing
  summary test of "AC-8 sensitive input" and makes the assertions of AC-2.
- The review checks, by reading, that spec 428 AC-8 carries the mark naming
  this spec's AC-1, and that its earlier text follows the mark unchanged.

## 6. Open decisions

None.
