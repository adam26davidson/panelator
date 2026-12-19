# 315. Scheduler doc comments sit on their own declarations

Status: written 2026-12-19 for issue #664; no earlier spec text is amended or superseded.
Class: tooling
Domain: backend
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md) sections 4 (agents resolve ordinary maintenance work) and 10 (small tooling work may hang directly off a top design).

## 1. Goal

Repair the five stacked doc-comment sites reported by issue #664 in the
scheduler source. A comment describes the declaration immediately after it,
not a member that was separated from it by a later insertion. Where two
comments describe one declaration, retain one accurate comment.

The five sites still exist at the starting head, `1d6aca32778e22ed0d2971e4451b2c38fe679f6b`:

| File | Current pairing | Intended pairing |
| --- | --- | --- |
| `tools/scheduler/src/actions/index.ts` | The spec 064 sweep comment precedes the spec 069 credentials comment and `credentials`. | The sweep comment precedes the existing `repoDir`, `serviceLog`, `activeIssues`, `onSweep` declaration group. |
| `tools/scheduler/src/service/loop.ts` | The AC-15 crash-safe resume comment precedes the comment and declaration of `#capabilityIssues`. | The AC-15 comment precedes `#resume`. |
| `tools/scheduler/src/chain/types.ts` | The spec 011/040 and spec 053 comments precede the spec 065 comment and `reserved`. | One doc block containing both held-work explanations precedes `heldWork`; the spec 065 comment stays on `reserved`. |
| `tools/scheduler/src/chain/machine.ts` | Two comments precede `ENDED`. | Only the more precise comment about stages a chain does not leave by itself remains. |
| `tools/scheduler/src/chain/driver.ts` | Two comments precede `pushedBranch`. | Only the comment that includes the null return on lookup failure remains. |

This is not a correction of [spec 127](../127-result-in-text-doc-comment-on-its-method/spec.md):
its section 2 expressly excludes these five sites, and its criteria cover
only the adapter comment it repaired. This spec changes no earlier
behavioural requirement and needs no marks on the specs cited in the comments.

**Comments move, declarations do not** *(agent's call)*. Keeping every
non-comment line unchanged makes the absence of a runtime or type-interface
change directly reviewable.

**No new lint rule or test** *(agent's call)*. The issue leaves this choice
to the spec. The multiline search from its evidence now also finds two newer
sites: the token-refresh comment above `blockEndsWhen` in the loop, and the
`ClosedWork` comment above `DroppedWork` in the chain types. A source-wide
zero-stacked-comments check would require repairing those additional sites,
which are reported separately rather than added to this issue. A check with
exceptions would encode known defects; a five-site wording/position test
would pin comment text rather than scheduler behaviour. The bounded repair
is instead checked by reading the complete implementation diff and the
resulting comment/declaration pairs. This does not claim that the scheduler
source as a whole is free of stacked doc comments.

## 2. Out of scope

- The two newer stacked-comment sites identified in section 1, any other
  comment cleanup, or a scheduler-wide absence-of-stacked-comments promise.
- A lint rule, source scanner, test, fixture, helper, dependency or test
  configuration change.
- Moving or changing any declaration, signature, field order, initializer,
  executable statement, persisted state, prompt or externally visible behaviour.
- Changing wording other than joining the two held-work explanations into
  one doc block and removing the two duplicate comments specified below.
- Changes to any existing spec, the charter, protected decisions, security
  review rules, sensitive-path routing or enforcement.

## 3. Acceptance criteria

- AC-1. **Sweep and credentials comments describe their own fields.** Given
  `ActionContext` in `tools/scheduler/src/actions/index.ts`, when its repaired
  source is read, then the existing spec 064 comment beginning
  "`sweep_volume` needs the repository" has moved unchanged to directly above
  the existing declaration group beginning `repoDir?:string;`, which also
  holds `serviceLog`, `activeIssues` and `onSweep`. The spec 069 AC-11 comment
  remains unchanged directly above `credentials`, without the sweep comment
  above it. The AWS and firmware comments keep their existing pairings.

- AC-2. **Crash-safe resume documentation belongs to resume.** Given
  `Scheduler` in `tools/scheduler/src/service/loop.ts`, when the repaired
  source is read, then the four-line doc block beginning "AC-15 from the
  record marked `resuming`" has moved unchanged from above the
  `#capabilityIssues` comment to directly above
  `async #resume(rec: PausedRecord, info: TickInfo): Promise<void>`.
  The existing missing-App-permission comment remains unchanged directly
  above `#capabilityIssues`. The comments on `#capabilityAnswer` and
  `#answerCapability` remain unchanged on those methods.

- AC-3. **Held work has one complete doc comment.** Given `ChainState` in
  `tools/scheduler/src/chain/types.ts`, when its repaired fields are read,
  then `reserved` retains only its unchanged spec 065 AC-1/AC-2 doc comment,
  and `heldWork` has one doc block directly above it containing, in order,
  the complete unchanged prose of the spec 011 AC-1/spec 040 comment and of
  the spec 053 comment about `carried`. Joining these two explanations uses
  one opening `/**` and one closing `*/`, not two adjacent doc blocks.
  `reserved` still precedes `heldWork`; their declarations are unchanged.

- AC-4. **ENDED retains the precise explanation.** Given
  `tools/scheduler/src/chain/machine.ts`, when the documentation immediately
  above `ENDED` is read, then it consists of exactly the existing comment
  "Stages a chain does not leave by itself; `liveness_expired` is invalid in
  them." The older comment "The ended stages (AC-27): nothing runs and
  liveness does not apply." is removed. `ENDED` and its values are unchanged.

- AC-5. **The remote lookup documents failure.** Given
  `tools/scheduler/src/chain/driver.ts`, when the documentation immediately
  above `pushedBranch` is read, then it consists of exactly the existing
  comment "Whether `branch` exists on origin (a live lookup, not the tracking
  ref); null when the lookup failed." The earlier version omitting the null
  return is removed. The function, including its `Promise<boolean | null>`
  signature and its catch returning null, is unchanged.

- AC-6. **The repair is comment-only and bounded.** Given the implementation
  PR's complete diff and changed-file list, when review reads them, then
  only the five source files in section 4 change, and their changes are
  exclusively the comment moves, doc-block joining and duplicate removals
  of AC-1 through AC-5. Every non-comment line remains unchanged, including
  declaration order and whitespace on those lines. The two newer sites in
  section 1 remain unchanged. No test is added, removed or changed.

## 4. Interfaces and files

There is no interface, schema, runtime or persisted-state change. The full
implementation file scope is:

- `tools/scheduler/src/actions/index.ts`: move the spec 064 doc comment to
  its sweep-context declaration group (AC-1).
- `tools/scheduler/src/service/loop.ts`: move the AC-15 doc block to
  `#resume` (AC-2).
- `tools/scheduler/src/chain/types.ts`: move and join the two held-work
  comments, retaining the reserved-number comment on `reserved` (AC-3).
- `tools/scheduler/src/chain/machine.ts`: remove the older `ENDED` comment
  (AC-4).
- `tools/scheduler/src/chain/driver.ts`: remove the older `pushedBranch`
  comment (AC-5).

All five files are sensitive because they are under tools/scheduler/.
No other sensitive path is authorized for the implementation. No permission,
credential, token handling, gate, bound or review enforcement changes.

Searches across repository tests for the five source paths, imports and
comment phrases found no test whose assertion becomes false or must gain
an assertion for this comment-only repair. In particular, the source scans
in the scheduler's actions and events tests check log writers and event
callers, not these comments, and remain valid. Existing runtime tests,
fixtures and helpers remain unchanged (AC-6).

The spec PR adds this spec and its entry in the parent's Children section;
the implementation PR does not edit either document.

## 5. Verification

- **Implementation review, by reading:** inspect the five final
  comment/declaration pairs and the complete diff against the handed-in
  merge base. Confirm the exact moves, the single combined held-work block,
  the two specified removals, and unchanged prose elsewhere (AC-1–AC-5).
- **Implementation review, by reading:** use the handed-in changed-file
  list and complete diff to confirm that only the five allowed files change
  and no non-comment line changes. In particular, the unrelated
  `blockEndsWhen` and `DroppedWork` sites are untouched (AC-6). This diff
  check, not an implement-stage command report, establishes the
  comment-only property.
- **CI:** the existing required `test` check must pass. No new workflow or
  check is introduced; existing scheduler behaviour tests continue to run
  under the repository's normal non-documentation-only PR checks. Review
  reads the required check's conclusion rather than running commands.
- **Spec PR validation:** the spec stage runs `pnpm test:docs`; the existing
  design-tree and spec tests validate the parent link, Children entry and
  required spec sections.

## 6. Open decisions

None.
