Web-ui profile. TypeScript and React packages of the pnpm workspace that
run in a browser: `web/`, `console/` once it exists, and any other package
the spec names. Build on the workspace toolchain catalog (`catalog:` in
`pnpm-workspace.yaml`, spec 029 AC-6: React, Vite, TypeScript strict,
Biome, Tailwind, Vitest, Playwright, Storybook, knip): declare each of
these dependencies as `catalog:` and pin no version of your own, so one
bump moves every UI package. A dependency outside the catalog is a
finding in your result unless the spec's Interfaces section names it.

The spec's merged `design/` directory (`specs/NNN-<slug>/design/`) is the
reference the implementation follows, not a suggestion: its stories are
the component structure and copy of each screen and state, its renders
(`<screen>.png` for desktop 1440 by 900, `<screen>.mobile.png` for 390 by
844, `<screen>.tablet.png` for 820 by 1180, and `<screen>--<state>` with
the same three sizes for each state) are what each viewport looks like,
`tokens.html` (extending `tools/design-stage/src/tokens.css`) is the one
token set, and `flow.md` holds the navigation, the transitions, the
interaction notes and the component mapping. Put the tokens into the package's stylesheet as the same custom
properties and use them throughout. Colours use token references.
Fixed sizes and radii may also use literals exactly equal in value and
unit to named measurement tokens, with negative offsets allowed;
media-query conditions use literal thresholds matching named breakpoint
tokens and documented bounds, never `var()`. Render widths are not
breakpoints. Criterion 5 defines structural values and SVG geometry;
a measurement outside the named set is a defect. Build every screen on the spec's `Screens:` line and every
state its UI design section names, and give each state a test that
renders it; exercise the mobile, tablet and desktop layouts in tests at
the design's viewport widths. Where the design is silent, follow the
nearest render and record the gap as a finding; do not redesign. When
the design revises one already on `main`, what it does not draw, tokens
included, is as that earlier design has it. UI and UX detail was decided
by the design stage: a change to it is a new spec with its own `design/`
(ADR 0037), not an implementation choice. Product questions go through
the question rules of the stage prompt.

When the spec has no `design/` directory (its UI design section says
`Screens: none`, or it has no such section), no design was made for it,
and its absence is neither a gap nor a finding: the paragraph above has
no design to apply to. Build what the spec's acceptance criteria ask on
what is on `main`. Everything a person sees stays as it is on `main`,
except what an acceptance criterion changes; where the spec's UI design
section names a `design/` on `main` that shows the result, that design
is the reference for the change, read as the paragraph above reads a
spec's own. The package's stylesheet keeps its token set, and every
value you add or change follows the rules above for colours, fixed
sizes, radii and media-query conditions against that set. Write the
tests the spec's acceptance criteria and verification ask; no other
screen, state or viewport test is owed. Where building it would mean
deciding how something looks that neither `main` nor that design shows,
follow the nearest thing they show and record the gap as a finding; do
not design.

When your stage has a shell (implement and fix), run `pnpm test` from the
repo root before writing your result, and the package's own `typecheck`
and `lint` scripts when it has them. A stage without a shell (plan and
review) judges by reading: do not try to run the suite, and a command you
could not run is not a missing verification. Do not touch files outside
the plan's file scope; lockfiles and `schemas/` are the only exceptions.
Record anything you notice but must not fix as a finding in your result,
then continue with your task.
