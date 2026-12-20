# 0038. Validate issue numbers throughout a waited-on sub-design

Status: accepted
Date: 2026-12-20
Decided by: the spec stage of issue #879 (agent's call)
Relates to: [spec 359](../../specs/359-waited-on-design-specs-record-their-issues/spec.md),
[spec 212](../../specs/212-sibling-after-follows-the-file-bullet/spec.md) AC-2,
[spec 209](../../specs/209-split-child-done-with-its-design/spec.md) AC-1 and
[ADR 0026](0026-split-child-done-when-its-design-is-done.md).

## Context

A sibling can wait on a whole sub-design. The shared completion judge walks
that design's children recursively. A spec file bullet with no recorded
issue counts as done and contributes its path to `unknown`. Consequently,
a waiting sibling can be released when such a spec merges, before it is
built. The design-tree check refuses numberless spec bullets named directly
by an `after:`, but not spec bullets inside a design named by that reference.
The existing spec 212 AC-2 test explicitly accepts two such nested bullets.

The investigation read both the judge and the validator and their tests;
the reported behavior is present. This is a local validation gap, not a
product decision or an uncertain change of architecture.

## Decision

Extend the design-tree check's existing requirement to every spec file
bullet recursively beneath a sub-design file sibling named by an `after:`.
Report the waiting sibling, the reference, the offending spec and its owning
design so the author knows which bullet needs its building issue. Walk only
file-child design links, terminate on repeats and preserve structural errors.

Do not change the completion judge, scan, report, parser or reference form.
Do not require numbers on design file bullets or on planned children. Do not
require them on unrelated spec bullets. Spec 359 supplies the contract and
regressions; spec 212 receives marks for the narrower exemption it replaces.

## Reasons and alternatives

- This makes the existing pre-merge protection apply at the same nesting
  depths as completion. The issue is known when its spec file bullet is
  written, and preserving that number is already required by the spec-stage
  instructions. No new GitHub data or inference about implementation is
  needed.
- Treating every nested unknown as not done in the scan would change spec
  209's fallback semantics, require runtime and report changes and leave
  malformed input waiting indefinitely without identifying it at the spec
  PR's required check. The validator gives the actionable failure earlier.
- Requiring numbers on every spec bullet would create unrelated migration
  work in the top designs. Only directly waited-on specs and descendants of
  explicitly waited-on designs need the requirement for this fix.

## Consequences

A new regression changes the former passing nested fixture into two errors;
a companion valid fixture proves that the design bullet itself still need
not record an issue. Recursive and malformed-tree cases pin the traversal.
Trees merged past a failed check retain the scan's existing unknown-as-done
fallback, and already-unblocked issues are not repaired. Runtime fallback
changes, issue-based alias resolution and retrospective repair are separate
work, not hidden parts of this decision.
