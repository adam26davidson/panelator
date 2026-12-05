# 127. The doc comment of `Adapter.resultInText` sits on `resultInText`, not on `hostRefusal`

Status: written 2026-12-05 from the delivery-system design for issue #272;
specs derived from that design need no maintainer approval (design section 11).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 4 (agents build from what the code says, with no
human to ask, so a comment on the wrong declaration misleads the next stage
that reads it);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-26 (on pi the plan,
review and question-check stages have read-only tools, so the scheduler takes
a missing result from the final assistant message: what `resultInText` is
for);
[059-full-disk-postpones-runs](../059-full-disk-postpones-runs/spec.md) AC-2
and section 5 (`Adapter.hostRefusal?(events): string | null`, the member
whose insertion separated the comment from its method). This spec marks no
earlier text: it moves a comment and changes nothing any spec promises.

## 1. Goal

`tools/scheduler/src/adapters/types.ts` declares the `Adapter` interface.
On `main` (commit 4498096) its lines 70 to 79 read:

```ts
  /**
   * True for a stage whose run has no tool that writes files on this harness: when its result file is missing, the
   * runner takes the result from the last JSON object in the final assistant text instead (final review T1).
   */
  /**
   * Spec 059 AC-2: a label (`ENOSPC`) when the harness refused every shell command of the run for a host resource, else
   * null. Not defined for a harness whose refusal message is not known.
   */
  hostRefusal?(events: unknown[]): string | null;
  resultInText?(stage: AgentStageName): boolean;
```

The first comment (lines 70 to 73) describes `resultInText`: it arrived with
that method in commit 3ff87ab, directly above it. Spec 059's implementation
(commit 2433a63) inserted `hostRefusal` and its comment between the two. So
`hostRefusal` now has two doc comments in front of it, the first of which is
about another method, and `resultInText` has none. A reader, an editor's
hover or a stage reading the file to learn what an adapter must provide gets
the wrong text for one member and no text for the other. The plan and
implement stages of issue #117 noticed it while placing a field in the same
file.

This spec moves the four lines of the `resultInText` comment to sit directly
above the `resultInText` declaration. Nothing else changes: no declaration,
no wording, no behaviour.

**The comment moves, not the declaration** *(agent's call)*. Moving the one
line `resultInText?(stage: AgentStageName): boolean;` up to line 74 would
give the same pairing with a smaller diff. The issue asks for the comment to
move, and with that choice the diff holds comment lines only, so the security
review of this sensitive path has no declaration to check. The order of
optional members in an interface means nothing to the compiler either way.

**No test** *(agent's call)*. A test for this would either pin the wording
and position of one comment, which fails on the next honest edit of that
comment, or be a general rule that no doc comment is directly followed by
another, which fails today in five other places of the scheduler's source
(section 2) that this issue does not cover. The change is checked by the
diff, by the commands of section 5 and by the typecheck; none of them needs
to stay in the suite once the lines are in place.

## 2. Out of scope

- The other places in `tools/scheduler/src/` where a doc comment is directly
  followed by another: `actions/index.ts` lines 35 and 36,
  `service/loop.ts` lines 481 to 486, `chain/types.ts` lines 118 to 120,
  `chain/machine.ts` lines 37 and 38, `chain/driver.ts` lines 561 and 562.
  Each needs its own reading (some are a comment separated from its
  declaration, some are two comments for one declaration, one of them
  stale). Reported as a finding by this spec's run; none is touched here.
- A lint rule or test against stacked doc comments. It cannot pass until the
  places above are repaired, and whether the repository wants it is for the
  issue that repairs them.
- The wording of either comment, including the reference "final review T1".
- Every declaration of `types.ts` and every other file: `resultInText` in
  `adapters/pi.ts`, its use in `runner/run.ts`, `hostRefusal` in
  `adapters/claude.ts`, and all tests stay as they are.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

- AC-1. **`resultInText` carries its comment.** Given
  `tools/scheduler/src/adapters/types.ts` after the implementation PR, when
  the `Adapter` interface is read, then the line directly above
  `resultInText?(stage: AgentStageName): boolean;` is the closing `   */` of
  a doc comment whose text is, word for word, the comment that is at lines 70
  to 73 on `main` ("True for a stage whose run has no tool that writes files
  on this harness: when its result file is missing, the runner takes the
  result from the last JSON object in the final assistant text instead (final
  review T1)."), with its four lines and their indentation unchanged.
- AC-2. **`hostRefusal` carries one comment, its own.** Given the same file,
  then the line directly above
  `hostRefusal?(events: unknown[]): string | null;` is the closing `   */`
  of the "Spec 059 AC-2: ..." comment, unchanged, and the line directly above
  that comment's opening `/**` is `isTurnEnd?(event: unknown): boolean;`. No
  doc comment in the file is directly followed by another doc comment.
- AC-3. **Only the four lines move.** Given the implementation PR, when its
  diff against `main` is read, then it changes
  `tools/scheduler/src/adapters/types.ts` and no other file; in that file
  the four lines of the comment of AC-1 are removed from above the
  `hostRefusal` comment and the same four lines are added below the
  `hostRefusal` declaration, directly above the `resultInText` declaration,
  so the file holds exactly the lines it held on `main`, in a different
  order. The members of `Adapter` are declared in the order they have on
  `main` (`harness`, `quotaHarness`, `buildCommand`, `judge`, `usage`,
  `isTurnEnd`, `hostRefusal`, `resultInText`, `probeCommand`), with the same
  signatures. No test is added, removed or changed.
- AC-4. **Everything still passes.** Given the implementation PR, then
  `pnpm test` from the repository root passes and
  `pnpm -F @panelator/scheduler typecheck` exits 0.

## 4. Interfaces and files

No interface, schema, prompt or behaviour changes. This list is the
implementation's file scope:

- `tools/scheduler/src/adapters/types.ts` (a sensitive path): inside
  `export interface Adapter`, the four comment lines beginning
  `   * True for a stage whose run has no tool that writes files` (with their
  `/**` and `*/` lines) move from above the `hostRefusal` comment to directly
  above the `resultInText` declaration. After the change the block reads:

  ```ts
    isTurnEnd?(event: unknown): boolean;
    /**
     * Spec 059 AC-2: a label (`ENOSPC`) when the harness refused every shell command of the run for a host resource, else
     * null. Not defined for a harness whose refusal message is not known.
     */
    hostRefusal?(events: unknown[]): string | null;
    /**
     * True for a stage whose run has no tool that writes files on this harness: when its result file is missing, the
     * runner takes the result from the last JSON object in the final assistant text instead (final review T1).
     */
    resultInText?(stage: AgentStageName): boolean;
    /** Spec 118 AC-4: the command of the smallest run that shows whether the harness can authenticate; only Claude has one. */
    probeCommand?(model: string): Command;
  ```

The spec PR itself adds this spec and lists it under `## Children` in the
delivery-system design; the implementation PR touches neither.

Everything under the scheduler's directory is a sensitive path (the
sensitive-path list in the agents directory), so the security review applies
to the implementation PR (spec 006 AC-9). The one sensitive file this spec's
implementation touches is named above; this section names no other path and
no directory, so the scope gate accepts no other sensitive file for this
spec. The change moves comment lines inside one interface; it touches no
gate, bound, label rule, permission or token handling. This spec plans no
change to the charter, to a protected maintainer decision, to the
sensitive-path list, to the security review criteria or instructions, or to
what decides that a sensitive diff gets the security review, that both
reviews must approve, or that a sensitive path must be listed in the spec.

## 5. Verification

Run from the repository root on the implementation branch, with
`F=tools/scheduler/src/adapters/types.ts`:

- `grep -n -B1 'resultInText?(stage' $F` prints `   */` on the line before
  the declaration, and `grep -n -B3 'resultInText?(stage' $F` shows the two
  text lines of the comment of AC-1 (AC-1).
- `grep -n -B5 'hostRefusal?(events' $F` prints, in order, the
  `isTurnEnd?(event: unknown): boolean;` line, the four lines of the
  "Spec 059 AC-2" comment and the declaration (AC-2).
- `rg -U -n '\*/[ \t]*\n[ \t]*/\*\*' $F` prints nothing; on `main` it prints
  lines 73 and 74 (AC-2).
- `diff <(git show origin/main:$F | sort) <(sort $F)` prints nothing: the
  file holds the same lines as on `main` (AC-3).
- `git diff --stat origin/main` lists only `$F`, with 4 insertions and 4
  deletions, and `git diff origin/main -- $F | grep '^[-+] '` shows the four
  comment lines once with `-` and once with `+` (AC-3).
- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean
  (AC-4).

## 6. Open decisions

None.
