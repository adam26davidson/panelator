# ADR 0039: Specs may plan addition-only sensitive-path coverage

Status: accepted 2026-12-21 (agent's call).
Issue: #883.
Implemented by: [spec 365](../../specs/365-spec-review-allows-sensitive-path-additions/spec.md).

## Context

Spec review criterion 7 says that a spec plans no change to how the charter
or a protected maintainer decision is enforced and includes the sensitive
paths among those means. Spec 006 AC-10's **What enforces the protection is
protected too.** paragraph and AC-21's **Review.** paragraph use the same
blanket language. Read literally, it includes adding coverage without
removing any existing coverage.

[Spec 087 section 2](../../specs/087-spec-041-schemas-not-a-sensitive-path/spec.md)
and [spec 157 section 2](../../specs/157-four-specs-schemas-not-a-sensitive-path/spec.md)
leave adding schemas to the list out of scope, citing criterion 7. Neither
makes adding that path part of its acceptance criteria. In contrast,
[spec 214 section 1](../../specs/214-sensitive-paths-cover-firmware-networking-and-hil/spec.md)
explicitly permits additions while retaining every existing line in order.
Its AC-1 and AC-2 require that extension. The issue reports that the spec
review approved this reading. Thus the rule leaves reviewers to reconcile
the blanket planning prohibition with an approved addition-only plan.

The delivery-system design section 5 permits reviewed changes to agents/
and protects maintainer decisions. Security criteria 5 and 9 protect against
weakening enforcement; they do not prohibit extending coverage. The
charter's prohibition on autonomous charter edits, the recorded decisions,
independent review, mandatory security review for sensitive diffs, both
approvals, and the listed-in-the-spec rule need no change to allow additions.

## Decision

Make an explicit, narrow exception in spec review criterion 7: a spec may
plan adding globs to agents/sensitive-paths.txt when every existing line,
comments included, remains unchanged and in its existing relative order.
Insertion between existing lines is allowed, as in spec 214; 'addition-only'
does not mean that additions must be at the end of the file.

Removing, narrowing or reordering an existing listed path is not covered
by this exception. Nor does it permit any weakening of the other enforcement
means. Retain the criterion's existing prohibitions outside this exception;
this decision is not a general permission to redesign enforcement merely
by claiming it is non-weakening. Keep the charter-edit prohibition and the
verified-answer requirement for protected decisions unchanged.

Record this exception as amendments to spec 006 AC-10's enforcement
paragraph and AC-21's review paragraph. Preserve specs 087, 157 and 214 as
history: their acceptance criteria are not changed. Decide no new coverage
for schemas/ or any other path here.

## Reasons

This resolves the concrete disagreement without changing a maintainer
promise or weakening any existing review obligation. Existing lines stay,
so no currently sensitive path loses its classification through the list
edit. The implementation changing agents/ is itself sensitive and must pass
both reviews under the existing rules. A static test can pin the exception
and its limits rather than pinning only the ambiguous blanket sentence.

This is an agent decision under delivery-system design section 3: a small,
reversible review-wording clarification consistent with section 5, not a
product decision or an uncertain change to major technical structure. This
ADR is required by the possible-design-flaw process, not by technical size.

## Alternatives

- **Forbid every list edit without a maintainer answer.** This makes adding
  coverage a human stop even though section 5 permits reviewed agents/
  changes and the security criteria already distinguish weakening from
  strengthening. It would also require revisiting spec 214 without any
  loss of protection established by its additions.
- **Leave the wording to each review.** This preserves the contradictory
  readings rather than resolving the reported flaw.
- **Replace every enforcement-change prohibition with a general
  non-weakening test.** This is broader than needed. Only the addition-only
  list exception is decided here; other prohibitions remain.

## Consequences

Future specs may propose new globs with the addition-only guarantee. They
still name the sensitive implementation files and receive the existing
reviews. A plan that also removes or rewrites an existing line cannot rely
on this exception even if it asserts equivalent coverage. The stricter
line-preservation requirement makes this exception reviewable from the diff
without a proof about glob equivalence.
