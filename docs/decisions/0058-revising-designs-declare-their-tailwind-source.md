# 0058. Revising designs declare their own Tailwind source

Status: accepted
Date: 2026-12-28
Decided by: the spec stage of issue #1802 (agent's call)
Relates to: [spec 577](../../specs/577-revising-design-tailwind-source/spec.md),
[spec 360](../../specs/360-landed-design-changes-through-a-new-spec/spec.md) AC-4,
[ADR 0037](0037-landed-design-changes-through-a-new-spec.md).

## Context

A revising design imports a landed design's kit and tokens. That does not
make the revising directory a source for the landed stylesheet's Tailwind
compilation. Spec 115's `design/design.css` explicitly adds shared UI and
its own directory. The design profile tells a revision to import the kit
but says nothing about adding the revision's directory as a source.

Issue #1802 reports that spec 443's first render lacked rules for new
pseudo-element utilities. Its landed `design/design.css` supplies the
working recipe: import spec 115's stylesheet and declare `@source "./";`.
The profile, both stylesheets and the Storybook setup were checked by
reading for this decision; this spec stage did not reproduce that render.
The new implementation test will exercise the source-scanning distinction.

## Decision

1. A revising design using Tailwind through a landed stylesheet adds its
   own `design.css`, imports the landed stylesheet there, declares
   `@source "./";`, and loads the local stylesheet from every story,
   directly or through its own shared kit. This is needed even if it adds
   no token. The design profile teaches the recipe, and the landed
   directory is not edited.
2. The renderer does not automatically widen the source set of every
   stylesheet it loads. The declaration remains with the design that
   needs it, following the proven spec 443 approach.
3. This fix does not fail a render simply because a class has no generated
   rule. Successful rendering is not proof of utility coverage. The
   profile states that limit and directs the author to inspect generated
   styles when a utility has no effect; the existing visual review stays
   in place. A real Vite/Tailwind regression tests the source declaration,
   alongside a profile test that pins the instruction.

## Reasons and alternatives

- **Local declarations preserve compilation context.** The inherited
  stylesheet carries its theme, which can differ from the renderer's base
  tokens. Adding a source only to the base preview stylesheet would not
  establish coverage in each imported stylesheet's own theme. The local
  import plus source makes the relationship explicit and travels with the
  revising design into the full catalogue.
- **Automatic renderer registration was not chosen.** It could remove an
  authoring step, but would need to define which independently compiled
  stylesheets receive which directories in both single-design and full
  catalogue modes. That is unnecessary machinery for this bounded gap;
  changing the existing source policy could also change landed renders.
- **A blanket missing-rule check was not chosen.** DOM classes include
  custom selectors, grouping markers and hooks, not just utility requests.
  Variants also need not match in the current state or viewport. Equating
  a missing generated rule or a currently unmatched selector with an error
  would reject valid stories. Recognizing only intended utilities would
  require another contract that this source-registration fix does not need.
  This decision does not remove the app's separate cleared-theme test.
- **The cost** is one small stylesheet and an import per Tailwind revision,
  plus continued visual inspection rather than universal runtime proof.
  Profile and compilation tests prevent the documented recipe from losing
  its source declaration unnoticed. They do not prove that every future
  author follows it or that a render is visually correct.

This is reversible tooling detail, not a product decision or a change to
ADR 0037's landed-design ownership rule. No new stage, gate, store or
security exception is introduced.
