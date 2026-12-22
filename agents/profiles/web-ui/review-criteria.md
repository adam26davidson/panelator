# Review criteria for web-ui implementation PRs (spec 098 AC-3)

The reference is the spec's merged `design/`: read its renders (the PNGs,
with Read) and stories, then the implementation's source, stylesheet and
tests. You have no shell and render nothing; a screenshot or a measurement
the PR description claims is a claim, not evidence. Judge from what you
can read, and name what you could not judge in `declined_to_judge`.

When the spec's design revises one already on `main`, read the two
together: the spec's own `design/` governs what it draws, and everything
it does not draw, tokens included, is as the earlier design has it.

1. The implementation matches the design's renders at all three
   viewports: `mobile` 390x844, `tablet` 820x1180, `desktop` 1440x900.
   For every named screen and state, the components, their arrangement
   and order, the copy, and the breakpoints at which the layout changes
   correspond to the story and its three renders; nothing is clipped or
   overlapping at any of the three widths.
2. Every screen on the spec's `Screens:` line and every state the spec's
   UI design section names is built, and each state has a test that
   renders it; the mobile, tablet and desktop layouts are each exercised
   by at least one test at that viewport width.
3. Tap targets are at least 44 CSS pixels on mobile, and text is at least
   14 CSS pixels, as the design was held to.
4. Text contrast meets WCAG AA (4.5:1 for body text, 3:1 for large text),
   using the design's tokens; a token pair the design already passed is
   not re-measured, a colour outside the set is checked.
5. The design's tokens are used throughout: the package's stylesheet
   carries the token set of `design/tokens.html`, with that of the
   design it revises when it revises one (or the base
   `tools/design-stage/src/tokens.css` when neither added any), as the
   same custom properties. Colours use token references. A fixed size
   or radius uses a token reference or a literal exactly equal in value
   and unit to a named measurement token; a negative offset may use the
   negative of that token's value. Zero, CSS layout keywords, relative
   percentage geometry, full-viewport sizing, grid fractions and unitless
   ratios are structural values, not missing measurement tokens;
   percentage radii still need a named radius token. In media-query
   conditions, use literal thresholds matching the design's named
   breakpoint tokens and documented bounds, not `var()`: CSS custom
   properties cannot be substituted there. Review query direction and
   bounds as well as numbers; render viewport widths are not breakpoints.
   An unnamed measurement or a value outside this set is a defect.

   Full-viewport sizing means 100vh/100vw, not arbitrary viewport-unit
   measurements. Relative percentage geometry includes chart positions,
   widths and transforms and skeleton widths; it does not exempt fixed
   lengths. Unitless ratios include line-height and flex/grid proportions,
   not React numbers that mean pixel dimensions. SVG viewBox coordinates,
   paths and drawing-space geometry are not CSS measurements, but the
   displayed width and height of an icon are. Colour keywords such as
   `transparent` and `currentColor` retain their CSS meaning; a literal
   colour is not allowed merely because it has a token's value.
6. The navigation, transitions and interaction notes of `design/flow.md`
   are implemented, and every transition the spec names reaches the
   screen the design says.
7. Toolchain dependencies are declared as `catalog:` from
   `pnpm-workspace.yaml`; a dependency outside the catalog is named in the
   spec's Interfaces section.
8. The PR edits nothing outside the plan's file scope (lockfiles and
   `schemas/` excepted) and changes nothing under the spec's own
   `design/`. It changes a file under another spec's `design/` only when
   the spec names that file, or when the plan lists it for a type-only
   fix that the design type check needs (spec 298); in both cases no PNG
   there changes, and every render there still shows what its story
   draws. A change to what a design on `main` draws is a new spec with
   its own `design/`, made by the design stage (ADR 0037).

Judge only against these criteria and the spec's acceptance criteria.
Every finding cites the criterion, the screen and state, the viewport
where it applies, and the file and line.
