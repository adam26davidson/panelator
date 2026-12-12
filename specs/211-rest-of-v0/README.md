# 211. The rest of v0, broken down into milestones 4 to 8 (split)

Issue #447 (the planned child `rest-of-v0` of
[docs/designs/product-v0-build.md](../../docs/designs/product-v0-build.md))
asked for the milestones after provisioning and for the children that build
them. That work is a breakdown, not one spec, so this directory holds no
`spec.md`; its number is not reused.

- The maintainer set the milestones: "A. Launch in the middle: 4 text/images →
  5 hosted launch → 6 feeds → 7 screens/control → 8 marketplace" (maintainer
  answer, question #7582302710). They are recorded in
  [docs/product-spec.md](../../docs/product-spec.md) section 12 as milestones
  4 to 8.
- Design: [docs/designs/product-v0-build.md](../../docs/designs/product-v0-build.md).
  Its `## Children` section holds the 59 planned children of milestones 4 to
  8 in place of the `rest-of-v0` bullet, as siblings of the children of
  milestones 1 to 3 and not as a nested design
  ([ADR 0016](../../docs/decisions/0016-product-breakdown-is-one-ordered-design.md),
  design section 4). Section 3 of the design lists them by milestone and
  section 6 gives the rules they share.

The scheduler files one `class:product` issue per planned child when this
change merges (spec 031) and closes issue #447; the work continues in those
issues.
