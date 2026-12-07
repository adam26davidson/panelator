# 156. The filer's resting-discard rows are checked against `triage-entry` before they are appended

Status: written 2026-12-07 from the delivery-system design for issue #340;
specs derived from that design need no maintainer approval (design section 11).
Amends [086-scheduler-records-use-their-schemas](../086-scheduler-records-use-their-schemas/spec.md)
AC-9 (which checks only the rows the filer appends when it applies a batch)
and AC-11 (which names `apply.ts` as the place `validate('triage-entry', ...)`
is called). Spec 086 is built (issue #173 closed), so the marks are plain ones,
and this spec's own build changes the code (section 5).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the findings filer and its triage log) and section 10 ("Small
work skips layers": a bug spec hangs directly off a top design);
[086-scheduler-records-use-their-schemas](../086-scheduler-records-use-their-schemas/spec.md)
section 1 ("Used through a reference, too late"; "The fix": writes are
checked and throw on a failure), AC-9 and AC-11;
consistent with [025-filer-results-and-wakes](../025-filer-results-and-wakes/spec.md)
AC-10 and AC-11 (the `rests_on_pr_state` rows this spec checks, whose
behaviour is otherwise unchanged).

## 1. Goal

Two places in the findings filer append rows to `findings/triage.jsonl`:

- `applyFilerResult` in `tools/scheduler/src/filer/apply.ts` appends a
  decision's row and its copies. Spec 086 AC-9 made it pass each row to
  `validate('triage-entry', row)` first and throw `invalid triage entry
  <ref>: ...` on a failure, so a malformed row never reaches the log.
- `discardsToReoffer` in `tools/scheduler/src/filer/input.ts`, called by
  `buildFilerInput`, appends the final rows of discards resting on a PR: a
  copy of the resting row with `rests_on_pr_state: 'merged'` when the PR
  merged, or `'reoffer_limit'` when it closed unmerged after the ref was
  re-offered `REOFFER_LIMIT` times (spec 025 AC-10, AC-11). It appends them
  with no check.

The copies pass today whenever the row they copy passes, but the row they
copy is read from the log, and reads are not checked (spec 086 section 2):
a row written before spec 086, or edited by hand, is not known to pass, and
its copy reaches the log unchecked, the "too late" case spec 086 section 1
describes.

After this spec both writers run the same check before they append.

*(agent's call)* The check is one exported function in `filer/input.ts`,
`checkTriageRows`, beside `TriageEntry` and `discardsToReoffer`, called by
both writers, so a third writer added later has one obvious thing to call and
the two cannot drift apart. `apply.ts` already imports from `input.ts`.

*(agent's call)* A failing row throws, as in `apply.ts`, rather than being
skipped with a log line. Spec 086 section 1 sets the rule for every record it
covers: writes are checked and throw on a failure. A row that fails here is a
copy of a row already in the log, so it fails only through drift between the
log and the schema or a hand edit, which spec 086 wants to fail loudly. The
throw makes the filer's standing run fail with a message naming the ref,
counted as a failure of the run like any other input error, and it
recurs on every build until the row is corrected. Skipping instead would leave the ref
resting, asked about on every build and never recorded, with only a log line
to show it.

## 2. Out of scope

- Which rows `discardsToReoffer` produces, when it asks GitHub, the
  `PR_CHECKS` and `REOFFER_LIMIT` bounds, the `filer-reoffer-limit` log
  line, and the re-offer itself (spec 025 AC-9 to AC-11). Unchanged.
- Recording a `finding.triaged` event for the resting-discard rows. These
  rows record none today, and this spec does not add one.
- Checking rows when the triage log is read (spec 086 section 2). Unchanged:
  a row written before spec 086 stays readable; only its copy is checked.
- `schemas/scheduler/triage-entry.json`, `TriageEntry`, `validate.ts` and its
  message format. Unchanged.
- Correcting rows already in a live triage log. Spec 086 section 1 checked
  the maintainer's live log against the tightened schema, and every row
  passed.

## 3. Acceptance criteria

"The validator's messages" for a failed `validate` are the strings
`validate` in `tools/scheduler/src/schema/validate.ts` builds, joined by
`; `, as in spec 086 section 3.

- AC-1. **One function checks the triage rows.** Given
  `tools/scheduler/src/filer/input.ts`, then it exports
  `checkTriageRows(rows: TriageEntry[]): void`, which passes every row to
  `validate('triage-entry', row)` in order and, at the first failure, throws
  `new Error(\`invalid triage entry ${row.ref}: ${errors.join('; ')}\`)`.
  Given `applyFilerResult` in `filer/apply.ts`, then it calls
  `checkTriageRows([row, ...copies])` before its `appendFile` of those rows,
  in place of its own loop, and the behaviour of spec 086 AC-9 is unchanged.
  Given `discardsToReoffer` in `filer/input.ts`, then it calls
  `checkTriageRows(final)` before its `appendFile` of `final`.
- AC-2. **A merged PR's row that fails is not appended.** Given a triage log
  whose last row for ref `1` is a discard resting on PR 73 that also carries
  a key the schema does not allow (`foo: 1`), and PR 73 merged, when
  `buildFilerInput` runs, then it rejects with `invalid triage entry 1: /
  must NOT have additional properties {"additionalProperty":"foo"}`, and
  `findings/triage.jsonl` is byte for byte unchanged.
- AC-3. **A re-offer-limit row that fails is not appended.** Given a triage
  log for ref `1` holding a discard resting on PR 73 and `REOFFER_LIMIT`
  further discards of it resting on PR 73 with `reoffered: true`, the last
  of which also carries `foo: 1`, and PR 73 closed unmerged, when
  `buildFilerInput` runs, then it rejects with the message of AC-2, and
  `findings/triage.jsonl` is byte for byte unchanged.
- AC-4. **Nothing of the build's final rows is appended when one fails.**
  Given two refs whose last rows rest on two merged PRs, oldest first a
  valid one (ref `1`, PR 73) and then one carrying `foo: 1` (ref `2`, PR
  74), when `buildFilerInput` runs, then it rejects with `invalid triage
  entry 2: / must NOT have additional properties
  {"additionalProperty":"foo"}`, and no row, not even ref `1`'s,
  is appended.
- AC-5. **Valid rows are appended as before.** Given the existing filer
  tests, including spec 025's "stays settled once merged and never asks
  about that PR again" and "re-offers a ref at most REOFFER_LIMIT times,
  then records and logs that it stays settled", then they pass unchanged.
- AC-6. **Every append to the triage log is checked.** Given
  `tools/scheduler/src/`, then every `appendFile` whose target is
  `findingsTriage` is preceded in the same function by a `checkTriageRows`
  call on exactly the rows it appends, and `validate('triage-entry'` occurs
  only inside `checkTriageRows`.
- AC-7. **The earlier text is marked.** Spec 086 AC-9 and AC-11 carry the
  marks of section 4 after their `AC-n.` numbers, before their bold titles,
  with the earlier text unchanged after them.

## 4. Amendments to earlier specs

Each mark reads `Amended by [156-filer-resting-discard-rows-checked](../156-filer-resting-discard-rows-checked/spec.md) AC-1:`
followed by its clause:

- [086-scheduler-records-use-their-schemas](../086-scheduler-records-use-their-schemas/spec.md)
  AC-9: the final resting-discard rows that `buildFilerInput` appends
  (`rests_on_pr_state` `merged` or `reoffer_limit`) are checked the same way
  before they are appended.
- [086-scheduler-records-use-their-schemas](../086-scheduler-records-use-their-schemas/spec.md)
  AC-11: the `'triage-entry'` check is made in `checkTriageRows` in
  `filer/input.ts`, which `apply.ts` and `discardsToReoffer` call.

## 5. Interfaces and files

- `tools/scheduler/src/filer/input.ts`: import `validate` from
  `../schema/validate.ts`; export `checkTriageRows` (AC-1) with a doc
  comment naming spec 086 AC-9 and this spec; in `discardsToReoffer`, call
  `checkTriageRows(final)` inside the `if(final.length)` block before the
  `appendFile`, so a failure leaves `triage` and `last` unchanged as well
  as the file.
- `tools/scheduler/src/filer/apply.ts`: the loop
  `for(const c of [row,...copies]){const v=validate('triage-entry',c);...}`
  becomes `checkTriageRows([row,...copies])`; the import from `./input.ts`
  gains `checkTriageRows`, and the `validate` import is removed if nothing
  else in the file uses it.
- `tools/scheduler/test/filer-results.test.ts`: in the spec 025 describe
  block for discards resting on a PR, cases for AC-2, AC-3 and AC-4. Each
  writes its triage rows straight to `paths.findingsTriage` (rows such as
  `{ref:'1',outcome:'discard',reason:'r',run_id:'run-0',at:'2026-10-26T00:00:00.000Z',rests_on_pr:73,foo:1}`)
  after queueing the records, sets the PRs with `merged` or `closed`,
  expects `buildFilerInput(d)` to reject with the message, and compares the
  file's text before and after.
- `specs/086-scheduler-records-use-their-schemas/spec.md`: the marks of
  section 4.
- The `## Children` section of `docs/delivery-system-design.md` lists this
  spec.

`tools/scheduler/` and `docs/delivery-system-design.md` are sensitive paths,
listed here so the scope gate accepts them and the security review runs.
`agents/sensitive-paths.txt`, the gates, the review criteria, the schemas and
the agent files are unchanged.

## 6. Verification

`pnpm test` from the repository root, which runs the scheduler's tests, and
`pnpm -F @panelator/scheduler typecheck`, which CI runs on the PR:

- AC-1, AC-6: by reading the two call sites, and by `grep -rn
  "findingsTriage" tools/scheduler/src` (two `appendFile` sites, each after
  a `checkTriageRows` call) and `grep -rn "validate('triage-entry'"
  tools/scheduler/src` (one match, inside `checkTriageRows`).
- AC-2, AC-3, AC-4: the three new `filer-results.test.ts` cases pass; on
  `main` they fail, since `buildFilerInput` resolves and appends the rows.
- AC-5: the existing `filer.test.ts` and `filer-results.test.ts` cases pass
  unchanged.
- AC-7: by reading spec 086 AC-9 and AC-11.

## 7. Open decisions

None.
