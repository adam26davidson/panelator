# 267. A torn line is no infra-health finding, because the readers already do what its by-hand repair would

Status: written 2026-12-14 for issue #529; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
AC-2 (amended, AC-2) and AC-4 (superseded, AC-1),
[198-spec-103-action-log-settle-drops-torn-lines](../198-spec-103-action-log-settle-drops-torn-lines/spec.md)
AC-3 (amended, AC-1) and
[204-action-log-torn-finding-needs-current-read](../204-action-log-torn-finding-needs-current-read/spec.md)
AC-1 (superseded, AC-1). All three are built (issues #254, #417 and #450
closed), so the marks are plain, and this spec's build changes the prompt
and the tests they describe.
Not a correction of a landed spec (spec 200): AC-1 removes a limit that
spec 103 AC-4 asks for.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (what only the maintainer can do), section 6.1 (infra health
judges whether the pipeline's own infrastructure needs a finding; a finding
goes to the findings filer) and section 10 ("Small work skips layers": a
bug spec hangs directly off a top design);
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
section 1 ("The fix": the repair is in the reading, nothing is written
back), section 2 (no repair of a file by the scheduler or a command), AC-1
(the tolerant reader), AC-2 (the `jsonl-skipped-lines` report), AC-3
(`skipped_lines` in the input), AC-4 (the two-reports limit) and AC-6 (the
tail read of the service log);
[198-spec-103-action-log-settle-drops-torn-lines](../198-spec-103-action-log-settle-drops-torn-lines/spec.md)
AC-3 and
[204-action-log-torn-finding-needs-current-read](../204-action-log-torn-finding-needs-current-read/spec.md)
AC-1 (the action log's reports, which its settle ends);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) (marks on a landed
spec's text).

## 1. Goal

Infra health stops filing a finding for a torn line in a JSONL state file.
The finding asks for a repair by hand that changes nothing any reader
returns, it is filed again by every sweep while the line stays in the
reports, and it reaches only the findings filer, which can neither make the
repair nor take it to the maintainer.

### What happened (spec agent's reading of the issue and the code, 2026-12-14)

The state volume filled on 2026-11-22 (#509, handled since by spec 114):
the service log holds two `ENOSPC: no space left on device, write` errors
at 23:12:56Z and a `downtime` record to 2026-11-23T04:37:14Z, and one line
of `log/service.jsonl`, at byte offset 12324862, was torn. From the restart
on, every infra-health input build read that line, skipped it and wrote a
`jsonl-skipped-lines` record naming it (five between 2026-11-23T04:39Z and
2026-11-24T07:51Z). Spec 103 AC-4's limit files a finding when the same
offsets appear in two or more reports of the last day, "filed once per
file"; the agent keeps no memory between runs, so each sweep that saw two
reports filed it again (queue refs 1350 and 1364 so far; ref 1364 became
#529).

The line was reported 32 hours after it was written, past the 24 hours of
`service_log`, because spec 103 AC-6's tail read stops only after a whole
64 KiB chunk that holds no record inside the window, and reports what it
skipped in every chunk it read; the downtime put the line close to the
first records after the restart, inside the chunk read past the cutoff.
AC-6 pins that rule ("the test pins the rule, not a stronger guarantee"),
and once nothing is filed for a torn line it no longer matters how long one
stays in the reports (section 2).

### The decision

*(agent's call)* The issue asks how the finding is filed once and how its
repair reaches the maintainer, or whether a command may repair a file that
no offset indexes. The answer is that no repair is owed, so there is no
finding to file once and nothing to take to the maintainer:

- Every file named in a `jsonl-skipped-lines` record is one read through
  spec 103's tolerant reader (`src/state/jsonl.ts`): the service log, the
  action log, the parameter history, the findings queue and triage log,
  the merges file, the contacts log and the monthly events file read for
  the AWS cost. A strict reader that met a torn line would throw, and its
  failure is reported by its own path, not as skipped lines.
- That reader already returns what the limit's repair rule leaves in the
  file: a NUL-prefixed record is returned whole (the rule removes the
  prefix "keeping the record it covers"), and a NUL-only or truncated line
  is skipped (the rule leaves it, or removes it only where no stored offset
  or line number depends on it). A truncated record cannot be restored by
  hand either: its bytes never reached the disk. So the repair changes no
  reader's result. Its only effect is that later reads stop reporting the
  line, which is the noise this spec removes at its source instead.
- The action log needs no repair either: its next settle rewrites it from
  its tolerant read (spec 198), which is why spec 204 counted its reports
  only while the line was still there.
- What tore the line is reported by its own limit: a full volume by the
  `disk_full` alarm and its finding, a crash by the unclean-restart count.
  The persistent-line limit never detected a tear; it fired on a line torn
  once and read many times.

So the limit is removed, with its repair rule and spec 204's action-log
clause, and the prompt says instead that a torn line is no finding and asks
for no repair, and that the summary names the files and offsets of the
build's `skipped_lines`. The reports themselves stay: the input keeps
`skipped_lines`, the service log keeps `jsonl-skipped-lines`, and a person
reading either can still find the line.

Nothing here is a product decision or a large technical decision: one
limit of an agent prompt is removed because the condition it reports
needs no action, and no recorded maintainer decision is touched.

## 2. Out of scope

- The readers, the `jsonl-skipped-lines` record, `skipped_lines` in the
  infra-health input and `schemas/scheduler/infra-health-input.json`:
  unchanged. Spec 103 AC-1 to AC-3, AC-5 to AC-7 and spec 204 AC-2 and AC-3
  keep their tests.
- The tail read's stopping rule (spec 103 AC-6), which keeps a torn line in
  the reports for up to one chunk past the 24-hour cutoff: with no finding
  depending on the reports, how long a line stays in them changes nothing
  any agent does.
- Repairing any state file, by hand, by the scheduler or by a command, and
  a notification to the maintainer about a torn line: there is no repair to
  make or to ask for (section 1).
- A writer that tears lines without a crash or a full volume (for example
  two processes appending at once). No limit detects that today, the
  removed one included, and the issue does not report it.
- The other by-hand repairs the prompt names (the `unreadable_files` limit:
  `disk-sweep.json`, `aws/cost.json`, `aws/ledger.json`, an agent's state
  file), which also reach only the findings filer: they are not this issue,
  and this spec's result records them as a finding.
- The torn line at offset 12324862 of the live service log: left as it is.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

*A torn line* and *the report* have spec 103 section 3's meanings.

- AC-1. **The prompt files no finding for a torn line.** In
  `agents/standing/infra-health.md`, the limit that begins "A torn line (one
  that did not parse, or parsed after leading NUL bytes were stripped)" is
  replaced by this limit, word for word apart from line breaks:
  "A torn line (one that did not parse, or parsed after leading NUL bytes
  were stripped), in `skipped_lines` or in a `jsonl-skipped-lines` record,
  is no finding and asks for no repair, however many reports name it: every
  reader of those files already returns what a repair by hand would leave
  (the record after a NUL prefix, nothing for the rest), and what tore the
  line is judged by its own limit (a full volume by `disk_full`, a crash by
  `restarts.unclean`). Name the files and offsets of this build's
  `skipped_lines` in the summary."
  The prompt no longer contains "torn line(s) in <file>", "removed by hand
  keeping the record it covers", "`index.sqlite` stores byte offsets",
  "For `actions/log.jsonl` the reports count only while" or "A single report
  with no earlier one is not yet a finding". The input description of
  `skipped_lines` and of the `jsonl-skipped-lines` records, and every other
  limit, are unchanged, and the registry still loads the definition (spec
  041) with the same `input`, `actions`, `trigger` and `tier`. This
  criterion supersedes spec 103 AC-4 and spec 204 AC-1, and amends spec 198
  AC-3, whose statement about the finding the rule files no longer applies.
- AC-2. **No by-hand repair is owed for a skipped line.** Spec 103 AC-2's
  `jsonl-skipped-lines` record keeps its fields and its once-per-read rule;
  its counts and positions locate the line for a reader of the log, and no
  repair by hand is asked for (section 1). This criterion amends spec 103
  AC-2's sentence that the record is "what a maintainer needs to find and
  repair the line by hand", and asks for no code change.
- AC-3. **The tests pin the new limit.** In
  `tools/scheduler/test/infra-health-input.test.ts`, the case "counts the
  action log's reports only while this build still finds the line (spec 204
  AC-1)" is replaced by a case titled "files no finding for a torn line
  (spec 267 AC-1)" that reads the prompt with whitespace collapsed, asserts
  it contains AC-1's limit and contains none of AC-1's five removed
  phrases. The spec 103 case that loads the registry (its word list:
  `skipped_lines`, `jsonl-skipped-lines`, "infra health input", and the
  `unreadable_files` words) passes unchanged. Spec 204's two input cases
  (AC-2 and AC-3: the start-up pair and a line still there) pass unchanged.

## 4. Interfaces and files

- `agents/standing/infra-health.md`: the torn-line limit replaced (AC-1).
- `tools/scheduler/test/infra-health-input.test.ts`: the spec 204 AC-1 case
  replaced by the spec 267 AC-1 case (AC-3).
- `specs/103-torn-jsonl-line-is-skipped/spec.md`,
  `specs/198-spec-103-action-log-settle-drops-torn-lines/spec.md`,
  `specs/204-action-log-torn-finding-needs-current-read/spec.md`: the marks,
  written in this spec's PR.
- docs/delivery-system-design.md: this spec under `## Children`, written in
  this spec's PR; the implementation does not change it.

No code under tools/scheduler/src/ changes, and no schema changes.
`agents/standing/infra-health.md` and `tools/scheduler/test/` are sensitive
paths; the security review applies to the implementation PR (spec 006
AC-9). The change removes one limit from an agent prompt, which takes away
a finding and grants the agent no action, and changes nothing in the
sensitive-path list, the security review's criteria or instructions, what
routes a sensitive diff to the security review, that both reviews must
approve, or that a sensitive path must be listed in the spec.

## 5. Verification

- `pnpm test:affected` from the repository root passes (for the `agents/` path it selects every test file under
  `tools/scheduler/test/`, the `test:docs` test files and the `tools/` tests
  that name a path under `agents/`, per spec 263's rule table), including the design-tree check
  for this spec's `Parent:` line and its Children entry.
- AC-1 and AC-3: the new case in `infra-health-input.test.ts` passes; on
  `main` before the change it fails, since the prompt holds "torn line(s)
  in <file>". `grep -n 'torn line' agents/standing/infra-health.md` finds
  only the new limit.
- AC-2: no code changes; spec 103's `jsonl.test.ts` and
  `jsonl-torn-line.test.ts` pass unchanged.
- Live, after the implementation merges: the next infra-health sweep whose
  input carries `skipped_lines`, or a `jsonl-skipped-lines` record, files
  no finding whose `what` starts "torn line(s) in", and its summary names
  the files and offsets.

## 6. Open decisions

None.
