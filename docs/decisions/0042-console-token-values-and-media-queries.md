# 0042. Console measurements may use exact token values; media queries use named literal bounds

Status: accepted
Date: 2026-12-21
Decided by: the spec stage of issue #882 (agent's call)
Relates to: [spec 364](../../specs/364-console-breakpoints-and-measurements/spec.md),
[spec 051](../../specs/051-console/spec.md) section 7,
[spec 098](../../specs/098-web-ui-profile/spec.md) AC-2 and AC-3,
[spec 215](../../specs/215-console-colours-come-from-tokens/spec.md), and
[ADR 0037](0037-landed-design-changes-through-a-new-spec.md).

## Context

Issue #882 reports that the console's stylesheet defines tablet/desktop
breakpoint properties as 820px/1440px while its media queries use
720px/1200px, with 1199px inclusive upper bounds. The shared design kit
uses those same queries. The design's token page explicitly records
720px/1200px transitions and separately lists 820 × 1180 and 1440 × 900
under "Rendered at". The existing browser tests likewise expect the rail
from 720px and table headers from 1200px. The stale properties are copied
from the design stage's base defaults; they are unused metadata in the
console, not instructions to change its approved layout.

Web-ui review criterion 5 requires the design's token set as custom
properties and forbids literal measurements outside it. CSS custom
properties cannot substitute into media-query conditions. The profile does
not explain how a reviewer judges those conditions or measurements the
design names without a token (pill radius and tap target, among others).
Many other existing fixed dimensions, including inline sizes and loading
placeholders, also need a named entry. Spec 215 fixed colours only and has
already been built; it does not settle these questions.

## Decision

1. **Keep the console's existing layout.** Its breakpoint properties are
   console-specific overrides: tablet 720px, desktop 1200px, and a named
   1199px tablet/narrow upper bound. The shared base defaults and all
   render viewports stay as they are. Preserve every media condition,
   including its direction, conjunctions and inclusive bound; replacing
   1199px with an exclusive 1200px bound would change fractional widths.
2. **Admit measurement literals by exact named-token membership.** A fixed
   size or radius may be a custom-property reference or a literal equal in
   value and unit to a named measurement token, including the negative of
   a named length for an offset. Add names for the console's existing
   missing measurements, in the token record, kit and app together. A
   number that merely occurs in prose, a swatch, a shadow or a render's
   dimensions is not a named measurement token. Radii have radius tokens.
3. **Media conditions use literal named thresholds and bounds.** Record the
   token-to-condition mapping and check values and query directions, not
   just whether a number appears somewhere in a token file. Do not write
   `var()` in conditions or add a preprocessing tool just for this repair.
4. **Distinguish geometry from fixed measurements.** Zero, layout keywords,
   relative percentage geometry, full-viewport filling, grid fractions and
   unitless ratios do not need length tokens. Percentage radii do. React
   numeric dimensions mean pixels and are not unitless ratios. SVG
   drawing-space coordinates are geometry, but displayed icon sizes are
   measurements. These distinctions apply to review as well as tests.
5. **Leave colours strict.** They continue to use references, not equal-value
   literals, and spec 215's tests remain. This is not a new colour policy.
6. **Preserve all screen renders.** Add/correct metadata and its token-page
   documentation only. Spec 364 names both landed design source edits and
   why their renders remain true, as ADR 0037 permits. The app and kit keep
   their existing ordinary declarations and markup. No PNG is regenerated.

## Reasons and alternatives

The design and executable layout evidence agree, so correcting unused
metadata is the clearly supported choice. Moving transitions to 820px and
1440px would instead change the UI between render widths and contradict
both the documented ranges and existing tests. No maintainer product or
protected technical decision requires that change.

Requiring every fixed length to use `var()` would not solve media queries
and would add a broad mechanical rewrite of the kit, inline component
styles and stories. Exact membership gives "outside the token set" a
precise, checkable meaning without such a rewrite. The cost is that changing
a size token later may also require changing equal-valued literals; the
membership regressions catch stale values. This trade-off is explicit,
cheap to reverse, and does not change any current visual choice.

Allowing anything described in prose would be too loose: incidental
numbers would silently become a size scale. Requiring explicit named
entries and testing source membership avoids that. Adding only pill and
tap-target names would leave many other fixed dimensions unaccounted for.
The inventory includes inline sizes, placeholders and the already-landed
console additions as well as the shared stylesheet.

Custom-media/Sass generation could replace query literals at build time,
but introduces dependencies and synchronization machinery for three stable
bounds when ordinary CSS plus a parity test suffices. Relaxing colour use
along with measurements is unnecessary and would undo the more specific
repair already delivered by spec 215.

This is an agent's technical consistency decision, not a request for a
new product promise, a costly structural commitment or a physical action.
Spec 364 carries it with regression tests and the matching builder/reviewer
wording. Security review and scope protections stay unchanged.
