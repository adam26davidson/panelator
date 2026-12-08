# 0024. The root README names the private predecessor without linking to it

Status: accepted
Date: 2026-12-07
Decided by: the spec stage of issue #724 (a possible design flaw its own
investigation settled; design section 3: the choice is a wording choice in
panelator's own README, cheap to reverse, with one clearly right answer while
the predecessor stays private). Carried by
[specs/179-readme-names-private-predecessor/spec.md](../../specs/179-readme-names-private-predecessor/spec.md).

## Context

The root README's "Predecessor" section links to
`https://github.com/adam26davidson/char-matrix-dashboard`. The maintainer
wrote that link in the repository's first commit (`1636adc`, 2026-10-02).
Spec 119 section 1 records the predecessor as private. Spec 142 added the
sentence that the predecessor is frozen. It kept the link and made the
`tools/hardware-check/` test require it. The maintainer's confirmation of
the freeze (question #7448048811) says nothing about visibility.

The spec stage of issue #724 checked whether the predecessor is visible to
the public. It sent unauthenticated HTTPS GET requests, with no token, to the
repository's page and API URL. Both returned `404`. The same request to
`https://github.com/adam26davidson/panelator` returned `200`. Panelator is
public, but its README sends every reader to a page that does not exist for
them.

The issue offered three ways out:

1. The maintainer makes the predecessor public and the README stays as it
   is.
2. The predecessor stays private and the README names it without a link.
3. Nothing changes, and the link works only for people who have access.

## Decision

1. **The README names the predecessor without a link.** The "Predecessor"
   section gives the name char-matrix-dashboard and the repository's path
   `adam26davidson/char-matrix-dashboard` as plain text. It says the
   repository is private, and the freeze paragraph of spec 142 stays.
2. **The test holds this decision.** The `tools/hardware-check/` test fails
   if the root README contains a URL to the predecessor.
3. **The predecessor's visibility is not changed or asked about.** It is
   the maintainer's repository and the maintainer's choice. No agent can
   reach it (the App's token reaches `adam26davidson/panelator` only). The
   README follows the predecessor's state as recorded in spec 119 and as
   checked here.

## Reasoning

Option 3 leaves a defect that every public reader hits: a link that 404s.
The "frozen, read-only" paragraph then sends readers to a page they cannot
see. Keeping a known-broken link is not a real choice.

Option 1 asks the maintainer to publish code they have kept private, as a
fix for a broken link in panelator's README. Whether to publish
char-matrix-dashboard is the maintainer's choice, and they can make it at
any time, for their own reasons. Panelator does not need it. Product spec
section 14 asks for the predecessor to be "frozen with a pointer here", and
that pointer runs from the predecessor to panelator. Nothing in the product
spec or the design tree promises a link in the other direction.

Option 2 fixes panelator's own text with what is known today, and it closes
no door. The README still says where panelator came from. Readers who have
access can still find the repository by its path. If the maintainer ever
makes the predecessor public, restoring the link is a one-line change to
the README plus a change to the test of decision 2. That small cost is why
this is a wording choice for an agent to make (design section 3: "a layout
or wording choice within an agreed design ... is decided by agents"), not a
product decision.

## Consequences

- Spec 142 AC-1 (the link stays where it is) and AC-2 (the test requires
  the link) are amended by spec 179.
- `hardware/README.md` names the predecessor without a link already and
  does not change.
- If the predecessor is made public later, a spec restores the link and
  supersedes decision 2.
