# 333. The filer reuses an open issue for a ref only when no triage row records it: a later decision on the same abandoned issue files its own issue

Status: written 2026-12-20 from the delivery-system design for issue #742;
specs derived from that design need no maintainer approval (design section 11).
Amends [008-agent-registry](../008-agent-registry/spec.md) AC-18 and
[037-filer-apply-lists-open-issues-once](../037-filer-apply-lists-open-issues-once/spec.md)
AC-4, both built (section 4).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6 (the findings filer turns queue records into issues and escalations);
[008-agent-registry](../008-agent-registry/spec.md) AC-16 (each decision is
written to `findings/triage.jsonl` once applied), AC-18 (the hidden marker,
"used so a crash does not file it twice") and AC-20 (`rewrite`: "a new issue is
filed (as `file`) that supersedes it");
[145-rewrite-keeps-answered-questions](../145-rewrite-keeps-answered-questions/spec.md)
AC-1 (the rewrite row's `issue` is the successor in the lineage).

## 1. Goal

Every decision the filer applies that files an issue files its own, with its
own title, body, class, question and block. The one exception stays the one
spec 008 AC-18 made: an issue that an interrupted batch created and did not
get to record is taken over instead of being filed a second time.

### What is wrong today

In `tools/scheduler/src/filer/apply.ts`, `file()` looks for an open bot issue
whose body carries `<!-- panelator-finding:<any run id>:<ref> -->` and returns
it instead of creating one. Any run id has to match, since the batch after a
crash has a new one.

For a queue record this is safe: once a decision has filed an issue for its
ref, the ref is not decided again. An abandoned issue's ref (`issue:<n>`)
comes back each time the issue is offered again. So:

1. A run decides `escalate` for `issue:7` and files #20, "Possible design
   flaw", with the marker for `issue:7`. The row for `issue:7` names #20.
2. #20's own chain ends in `abandoned`, so #20 is still open, and #7 is
   offered to the filer again (`buildFilerInput`).
3. A later run decides `rewrite` for `issue:7`. `file()` finds #20 and returns
   it. The rewrite's title, body, class and `blocked_by` are never filed, #7
   is closed with `Superseded by #20`, the issues that waited on #7 now wait
   on #20, and the row makes #20 the successor of #7 in the lineage of spec
   145.

A second `escalate` of #7 is lost in the same way: its question is never filed.

### The fix *(agent's call)*

The triage log already tells the two cases apart. A row is appended only after
its decision was carried out, and it names the issue the decision filed. An
open issue with the ref's marker that a row for the ref names therefore
belongs to an earlier, finished decision. One that no row for the ref names
was left by a batch that stopped between creating the issue and writing the
row. `file()` takes over only the second kind.

Options not taken. Matching only the current run id would end the crash
recovery, because the next batch has another run id. Putting the outcome in
the marker would still confuse two escalations of one issue, and would change
a format that issues on GitHub already carry. No ADR: the change is small and
cheap to reverse (design section 3, item 2).

## 2. Out of scope

- The marker's text and the pattern that matches it (spec 008 AC-18, spec 076
  AC-4), the one listing per batch (spec 037), and what happens to an issue
  that is taken over after a crash (spec 066 AC-5, spec 135): unchanged.
- The `merge_into` comment guard (spec 076 AC-4). Only queue records are
  merged, and a merged ref is not decided again.
- **An interrupted decision followed by a different one.** When a batch stops
  after creating an issue and before its row, the next run judges the ref
  afresh and may choose another outcome. The unrecorded issue is still taken
  over, as today. Refusing it would leave an open issue that nothing records
  beside a second one for the same ref, which is what the marker exists to
  prevent.
- The earlier decision's issue. It stays open with its labels and comments as
  they are. When it is itself labelled `abandoned`, the filer decides on it
  under its own ref.
- An issue that was rewritten, then reopened by hand and rewritten again. The
  second rewrite files its own issue under this spec, and spec 145 AC-2 says
  what two successors mean for the lineage (neither inherits).
- Rows, closed issues and comments that earlier runs wrote: not repaired.
- The filer's prompt and the schemas under `schemas/scheduler/`.

## 3. Acceptance criteria

"Given" states use the fakes of `tools/scheduler/test/filer.test.ts`: a
temporary state directory, and a mocked GitHub client whose bot login is `bot`
and whose `createIssue` returns 42. A *recorded* issue of a ref is one that at
least one row of `findings/triage.jsonl` with that `ref` names as its `issue`,
whatever the row's outcome, run id or age.

- AC-1. **A rewrite after an escalation files its own issue.** Given abandoned
  issue 7, an open bot issue 20 whose body carries
  `<!-- panelator-finding:old-run:issue:7 -->`, and a triage row
  `{ref: "issue:7", outcome: "escalate", issue: 20}` more than 7 days old,
  when a result deciding `rewrite` for `issue:7` is applied, then
  `createIssue` is called once with the rewrite's title, a body that holds the
  rewrite's body and ends with the new run's marker for `issue:7`, and the
  rewrite's class label; issue 7 is closed with a comment starting
  `Superseded by #42:`; and the new row has `outcome: "rewrite"` and
  `issue: 42`. No comment is posted on issue 20, no label of it is changed and
  it is not closed.
- AC-2. **The block and the re-point follow the new issue.** Given the state
  of AC-1, a rewrite whose `issue.blocked_by` is `[94]` with 94 open, and an
  open bot issue 140 labelled `blocked` whose latest blocked-by marker names
  7, when the result is applied, then issue 42 is created with `blocked`, the
  comment of spec 066 AC-3 is posted on 42, the row carries
  `blocked_by: [94]`, and the re-point comment on 140 (spec 066 AC-6) names 42
  and not 20.
- AC-3. **A second escalation files its own question.** Given the state of
  AC-1 and a result deciding `escalate` for `issue:7`, when it is applied,
  then `createIssue` is called once with a body that starts with
  `Possible design flaw` and holds the new question, and the new row names
  issue 42.
- AC-4. **A crash still files nothing twice.** Given an open bot issue that
  carries the marker of the decision's ref and that no row for that ref names,
  when a `file`, `escalate` or `rewrite` decision for the ref is applied under
  a new run id, then `createIssue` is not called and the row names that issue.
  This holds when the triage log is empty, when it holds only rows for other
  refs (one of which may name the same issue), and when the ref's own rows
  name no issue or another issue.
- AC-5. **A crash after an earlier decision takes over the right issue.**
  Given the state of AC-1 and also an open bot issue 41 carrying
  `<!-- panelator-finding:crashed-run:issue:7 -->` that no row names, listed
  after issue 20, when a result deciding `rewrite` for `issue:7` is applied,
  then `createIssue` is not called, issue 7 is closed with a comment starting
  `Superseded by #41:`, and the row names 41. The result is the same when 41
  is listed before 20.
- AC-6. **No further calls.** Given any of the batches above, then the open
  issues are listed once (spec 037), and the recorded issues are read from the
  triage rows `applyFilerResult` already holds, with no other read of the file.

## 4. Amendments to earlier specs

This PR prepends a mark to each unit below; the earlier text follows unchanged.

- Spec 008 AC-18: `Amended by [333-filer-reuses-only-unrecorded-issues](../333-filer-reuses-only-unrecorded-issues/spec.md) AC-1: an open issue that a triage row for the ref already names is not reused, and the decision files its own issue.`
- Spec 037 AC-4: `Amended by [333-filer-reuses-only-unrecorded-issues](../333-filer-reuses-only-unrecorded-issues/spec.md) AC-4: the issue is reused only when no triage row for the ref names it.`

Spec 066 AC-5 and spec 135 describe the issue that "the duplicate search of
spec 008 AC-18" finds. They follow the amended search and need no mark. Spec
145 is not marked: its lineage still reads the row's `issue`, which is now the
issue the rewrite filed.

## 5. Interfaces and files

- `tools/scheduler/src/filer/apply.ts`: in `file()`, the `existing` lookup
  also requires that no entry of the batch's `triage` array has
  `ref === dec.ref` and `issue` equal to the candidate's number. The array is
  the one `applyDecisions` is given and appends to. The comment on the lookup
  says that a recorded issue belongs to an earlier decision (AC-1 to AC-6).
  No signature changes.
- `tools/scheduler/test/filer.test.ts`: new cases for AC-1 to AC-6.

The searches for tests that name spec 008 AC-18, spec 037 AC-4, the finding
marker or the changed source file find no existing assertion that the change
makes false. The crash cases in the test file above (the stable source
markers, the spec 037, 066 and 135 cases) give no row that names the issue
they reuse, so they stay as they are and hold part of AC-4.

Everything under tools/scheduler/ is a sensitive path, so the implementation
PR gets the security review. The change adds no outbound call, credential or
shell execution, and touches no sensitive-path list, review criterion or
maintainer answer.

## 6. Verification

- `pnpm test:affected` from the repository root, run by the implement stage,
  and CI's required `test` check, which runs the whole suite, pass with the
  new cases.
- The implement stage runs the new cases of AC-1, AC-2, AC-3 and AC-5 (with
  issue 20 listed first) before changing the source file and reports in the
  PR's description that they fail there. AC-4 passes before and after.
- The review reads `file()` and checks that the lookup excludes an issue only
  through a row with the decision's own ref, and that the existing crash cases
  are unchanged in the diff.

## 7. Open decisions

None.
