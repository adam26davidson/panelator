# 204. Infra health files a torn-line finding for the action log only while its own read still finds the line

Status: written 2026-12-09 for issue #450; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks [103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
AC-4 (AC-1) and two units of
[198-spec-103-action-log-settle-drops-torn-lines](../198-spec-103-action-log-settle-drops-torn-lines/spec.md):
section 1's subsection "The decision on point 1" (AC-1) and AC-3 (AC-1).
Both specs are built (issues #254 and #417 closed), so the marks are plain;
this spec's build changes the prompt they describe.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health, the agent that judges whether the pipeline's own
infrastructure needs a finding) and section 10 ("Small work skips layers":
a bug spec hangs directly off a top design);
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
AC-2 (the `jsonl-skipped-lines` report), AC-3 (`skipped_lines` in the infra
health input), AC-4 (the two-reports rule) and AC-5 (`ActionLog.list()`
through the tolerant reader);
[198-spec-103-action-log-settle-drops-torn-lines](../198-spec-103-action-log-settle-drops-torn-lines/spec.md)
AC-1 to AC-3 (the action log's settle rewrites it from its tolerant read, so
its reports point at a line only until that settle);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) (marks on a landed
spec's text).

## 1. Goal

A torn-line finding for `actions/log.jsonl` names a line that is still in
the file.

### What happens today (spec agent's reading of the code, 2026-12-09)

Spec 103 AC-4's limit in `agents/standing/infra-health.md` makes a file a
finding when the same offsets appear in two or more reports: this build's
`skipped_lines` and an earlier `jsonl-skipped-lines` record of the last day,
"or two earlier ones". It assumes each report is a separate read of a file
that is still torn. The action log breaks that assumption in two ways, both
from `tools/scheduler/src/actions/log.ts`:

- At service start, `markStalePending` reads the log through `list()` (one
  report) and, for a pending row, calls `settle`, which reads it again
  under the lock (a second report, same file, same offsets, since nothing
  wrote the file in between) and then rewrites the log from the rows it
  read, without the skipped lines (spec 198 AC-1).
- An infra-health or audit input build reads the log (one report), and a
  later `settle` of any action reads it again (a second report) and
  rewrites it.

Either way the service log of the day holds two reports with the same
offsets for a line no longer in the file, and the next infra-health run is
told to file "torn line(s) in actions/log.jsonl" with a hand-repair rule.
Spec 198 stated this as a finding "that needs no hand repair" and left the
prompt unchanged; issue #450 asks that the finding not be filed.

### The fix

*(agent's call)* The limit counts reports of the action log only while the
line is still there: a finding for `actions/log.jsonl` needs this build's
`skipped_lines` to name the action log with the same offsets, beside at
least one earlier report. `buildInfraHealthInput` reads the action log on
every run (spec 103 AC-3), and it reads the service log before the action
log, so this build's own action-log report is never also among the
`service_log` records it carries: "this build's report" and "an earlier
report" are always two reads. Every other file keeps the rule as spec 103
AC-4 wrote it.

The two other fixes the issue offered are not taken:

- *Have one start-up operation read the log once* (or have `settle` not
  report). It removes the duplicate at service start but not the second
  case above: an input build's report and a later settle's report are still
  two reports for a line the settle then drops. A `settle` that reports
  nothing would also lose the one record of what its rewrite dropped (spec
  198 section 1, third reason). The prompt rule fixes both cases and leaves
  the code as spec 198 pinned it.
- *Require this build's report for every file.* Infra health's own build
  reads only the service log's last day and the action log; the findings
  queue, the triage log, the parameter history and the readers of spec 195
  are reported only by other agents' builds and the shortlist, so for them
  two earlier reports are the only evidence there can be. Those files are
  never rewritten by their readers (spec 198 AC-2), so their offsets stay
  true and the rule stays right for them.

A torn action-log line that no settle has yet dropped is still reported by
every build and still becomes a finding once it recurs, as spec 103 AC-4
intends: the line is in the file, and the hand repair the finding asks for
(or the next settle) removes it.

## 2. Out of scope

- Any change to `ActionLog` (`list`, `settle`, `markStalePending`) or to
  `src/state/jsonl.ts`: service start still writes two reports for a torn
  action log with a pending row, and spec 198 AC-1's test is unchanged.
- The input builders and the schema: `skipped_lines` and `service_log`
  already carry what the rule reads.
- The rule for every file other than `actions/log.jsonl`, the finding's
  `what`, `evidence`, `noticed_how` and repair rule, and the prompt's other
  limits.
- Issue #417's correction of spec 103's text about the rewrite, which spec
  198 made.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

*A NUL-only line*, *a torn line* and *the report* have spec 103 section 3's
meanings.

- AC-1. Superseded by [267-torn-line-is-no-finding](../267-torn-line-is-no-finding/spec.md) AC-1: **The prompt counts the action log's reports only while the line is
  there.** `agents/standing/infra-health.md`'s torn-line limit (spec 103
  AC-4) gains, after its sentence ending "or two earlier ones" and its
  finding's fields, and before "A single report with no earlier one is not
  yet a finding", this sentence, word for word apart from line breaks:
  "For `actions/log.jsonl` the reports count only while this build's
  `skipped_lines` names that file with the same offsets: the action log's
  next settle rewrites it without the lines its read skipped (service start
  over a torn log with a pending row reports them twice and then drops
  them), so earlier reports whose offsets this build no longer reports are
  no finding." The rest of the limit is unchanged, and the registry still
  loads the definition (spec 041). This criterion marks spec 103 AC-4 and
  spec 198 section 1's "The decision on point 1" and AC-3, whose statement
  that the action log's rule fires once, on lines already removed, no longer
  holds.
- AC-2. **The input shows the start-up pair without the line.** Given a
  state root whose action log holds a NUL-only line followed by a valid
  pending row, when `ActionLog.markStalePending()` runs on it and then
  `buildInfraHealthInput` runs with `log` set and `now` a minute later,
  then `service_log` holds two `jsonl-skipped-lines` records whose `file`
  is the action log and whose `offsets` are equal, `skipped_lines` holds no
  entry for the action log, and the action log holds the one row, settled
  `failed`. This is the state the sentence of AC-1 reads as no finding; the
  test pins it so that a change to the reads or the rewrite that would make
  the sentence wrong fails it.
- AC-3. **The input shows a line still there.** Given a state root whose
  action log holds a NUL-only line followed by a valid applied row and
  nothing settles in between, when `buildInfraHealthInput` runs twice with
  the same `log` writing to the service log, then the second build's
  `skipped_lines` holds an entry for the action log whose `offsets` equal
  those of the first build's `jsonl-skipped-lines` record in the second
  build's `service_log`: the pair AC-1 still counts as a finding.

## 4. Interfaces and files

- `agents/standing/infra-health.md`: the sentence of AC-1 in the torn-line
  limit. `agents/` is a sensitive path.
- `tools/scheduler/test/infra-health-input.test.ts`: one case asserting the
  prompt holds the sentence of AC-1 (whitespace collapsed, as the file's
  other prompt cases do) and that the limit's words "or two earlier ones"
  and "A single report with no earlier one is not yet a finding" remain; one
  case each for AC-2 and AC-3, using `ActionLog` from
  `tools/scheduler/src/actions/log.ts` and a `log` that appends to the
  service log through `ServiceLog`. `tools/scheduler/` is a sensitive path.
- `specs/103-torn-jsonl-line-is-skipped/spec.md`: one mark, after `AC-4.`
  and before the existing mark of spec 198:
  `Amended by [204-action-log-torn-finding-needs-current-read](../204-action-log-torn-finding-needs-current-read/spec.md) AC-1: for the action log the reports count only while this build's skipped_lines names the same offsets.`
- `specs/198-spec-103-action-log-settle-drops-torn-lines/spec.md`: two
  marks, a block quote under `### The decision on point 1` and text after
  `AC-3.` and before its bold title:
  `Amended by [204-...](...) AC-1: the rule no longer fires for lines the settle has removed, because the action log's reports count only while this build still reports them.`
- `docs/delivery-system-design.md`: this spec under `## Children`.

No production code or schema changes. The change edits one limit of an
agent prompt and adds tests; it changes nothing in the sensitive-path list,
the security review's criteria or instructions, what routes a sensitive
diff to the security review, that both reviews must approve, or that a
sensitive path must be listed in the spec.

## 5. Verification

- `pnpm test` from the repository root passes on the implementation PR,
  including the new `infra-health-input.test.ts` cases and the design-tree
  check for this spec's `Parent:` line and its Children entry. The spec PR
  itself is documentation only (`specs/` and
  `docs/delivery-system-design.md`) and runs `pnpm test:docs`.
- AC-1: `grep -n 'actions/log.jsonl' agents/standing/infra-health.md` finds
  the sentence; the prompt case fails on `main` before the change.
- AC-2 and AC-3: the two input cases pass on `main` as it stands (they pin
  the input the sentence reads) and fail if the start-up reads stop
  reporting the same offsets, if the settle stops dropping the line, or if
  the infra-health build stops reporting the action log.
- The marks are present in specs 103 and 198 with the earlier text
  unchanged after them (`git diff` on those files shows only added text).

## 6. Open decisions

None.
