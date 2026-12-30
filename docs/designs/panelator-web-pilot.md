# Panelator web design system pilot

Parent: docs/product-spec.md

Apply [product section 7](../product-spec.md#7-web-app) to Board Settings. A person
checking a disconnected board should see the connection state immediately, find
the timezone and know which board a reset affects. Changing the web theme must
preserve focus, unsaved values and everything on the panel.

## Reference and scope

The visual reference is the root `DESIGN.md` from
[PR #2238](https://github.com/adam26davidson/panelator/pull/2238).
Land that reference before merging this breakdown. The first child covers
infrastructure without changing a screen. The second enables the design stage
to render these fonts before a visual child starts. Both belong in this
breakdown because `after:` can only name siblings.

[The working prototype](https://github.com/adam26davidson/panelator/commit/9158277b8272de2f9285fadfec5d4487d08d8809)
is available on `codex/web-pixel-pilot`. It includes controls, stories, a route
and offline fonts. Inspect individual files from that revision as needed.
The delta from `329ce1981b04db31e38e6299280d99fdfb737bfe` isolates the pilot.
Reuse reviewed pieces within each child's scope. Keep the existing branch
intact, avoid a wholesale cherry-pick and check current main for work already
landed. The design review and tests below still apply.

### Visual contract

- Wave is the first-visit theme. Keep a labeled Loop choice and remember it
  independently of the LED/raw setting. Resolve colors by role. A selected
  option, keyboard focus and the main command must remain visually distinct.
- Render Spleen from the 8 × 16 bitmap at 16 px for labels and 32 px for
  headings. Use GNU Unifont at 16 px for values, hints and missing glyphs.
  Verify Japanese text and a long board name. Retain the font licenses.
- One virtual pixel is 2 CSS px. Use square 4 × 4 px opposing corner cuts,
  48 px buttons and fields, a 2 px selection inset and a 4 px switch inset.
  The switch has a 56 × 32 px track and a 24 px thumb. Keep hit targets at
  least 44 px tall. Respect keyboard focus, forced colors and reduced motion.
- Use the existing recolorable SVG in navigation at 72 × 34 px. Preserve
  the two color roles and transparent background. An explicit replay in
  the component catalogue may use the six assets from PR #2237. Keep
  navigation static. No new startup or panel playback behavior.

### Review and isolation

Apply [ADR 0037](../decisions/0037-landed-design-changes-through-a-new-spec.md)
for visual changes. Each visual spec names fresh screens and states, identifies
any earlier design it revises, and has its own reviewed stories, flow, token
record where needed and renderer-produced images before implementation.
Keep historical design directories intact. Verify both themes at 390 × 844,
820 × 1180 and 1440 × 900. Check wrapping, focus visibility, error text and
legible primary actions at each width. Compare the implementation with the
approved renders. Keep visual choices out of infrastructure-only changes.

Opt in by subtree, including associated dialogs. A legacy page and the delivery
console keep their current appearance. Use the existing web checks to detect
token drift, missing fonts and incorrect component geometry. Exercise one
unchanged page, and compare the same simulator input before and after a theme
change. Raw pixels, LED scale, user artwork and widget defaults must agree.
Use local fixtures and mocked requests. No hardware commands are needed.

## Boundary after the pilot

The pilot ends with Board Settings. Review it before adding more planned
children. The next groups would be sign-in, claiming and account pages,
the board list and asset library, then the simulator and editor. The editor
needs explicit checks for overlays, inspector density and LED scaling.
Keep stock widgets in their existing product workstream. Changes to widget
output require their own specs and golden frames at actual LED sizes.

## Children

- planned: web-pixel-foundations
  title: Generate scoped web tokens, bundle pixel fonts and store the theme
  brief: Implement the nonvisual foundation under web/ from root DESIGN.md. Use the
    prototype's web/pixel-tokens.ts and web/src/shared/ui/pixel/ as references. Generate
    both palettes, spacing and type metrics with a deterministic drift test. Supply the
    licensed local font files and reproducible conversion from sdk/conformance/fonts/.
    Provide scoped theme CSS and a preference API with Wave fallback, persisted Loop,
    blocked storage handling and isolation from panelator.look. Test parity and storage.
    Keep new styles opt-in and leave all routes and shared controls visually unchanged.
  class: class:product
- planned: web-pixel-design-stage
  title: Render and review the companion app's scoped pixel typography
  brief: In an automation spec explicitly name agents/stages/design.md, the affected
    instructions or review criteria under agents/profiles/design/ and agents/profiles/web-ui/,
    and tools/design-stage/. Scope the system-font rule so opted-in companion web stories
    share the foundation CSS and local fonts. Check hierarchy, spacing, focus and contrast
    against DESIGN.md and the spec's own approved renders. Test that real Spleen and
    Unifont faces load before capture, including Japanese fallback, and that a missing
    face fails clearly. Prove an ordinary unscoped story still works. Preserve existing
    review, security, render provenance and typecheck requirements.
  after: web-pixel-foundations
  class: class:tooling
- planned: web-pixel-controls
  title: Design and implement accessible pixel controls in Wave and Loop
  brief: Create a web-ui spec with new component screens and stories for buttons,
    labeled inputs, selects, segmented choices and switches. Use the prototype controls
    and tests under web/src/shared/ui/pixel/ as a starting point. Verify computed
    dimensions, cut corners, selection and thumb positions, keyboard navigation, focus,
    labels, errors, busy and disabled behavior. Preserve native semantics and ensure
    switches work with Space and radio groups with arrow keys in a real browser.
    Leave layout, cards, branding and production route adoption to siblings.
  after: web-pixel-design-stage
  class: class:product
- planned: web-pixel-surfaces
  title: Design and implement cards, status treatments and the static brand header
  brief: Create a web-ui spec for the opt-in frame, section cards, facts, connection
    states, loading, missing and error treatments in isolation. Provide slots for
    actions and theme choice. Reuse assets/brand/panelator/logo.svg and the prototype's
    logo and frame work. Check all six optional catalogue replays against the manifest
    timing, full frame replacement, final still and reduced motion. Verify long content,
    contrast and responsive hierarchy in both themes. Leave controls and routing to
    siblings and keep default consumers unchanged.
  after: web-pixel-design-stage
  class: class:product
- planned: web-pixel-board-settings
  title: Adopt the pixel system on Board Settings and prove route isolation
  brief: Create a web-ui spec revising the Board Settings and timezone designs in
    specs/241-web-login-and-boards/spec.md and specs/248-web-board-timezone/spec.md.
    Use fresh screen names and the state stories in web/src/pages/board-settings/.
    Compose the frame, controls and cards on this route only. Keep the home link,
    account actions, timezone search, unsaved state, refresh and reset behavior.
    Exercise connected, offline, refresh unknown, confirmation, missing, loading
    and failed states in both themes. Test keyboard operation, save retry, duplicate
    prevention, exact reset-name matching, cancellation and focus return. Check
    persistence on reload and the isolation evidence above. Stop at this route.
  after: web-pixel-controls, web-pixel-surfaces
  class: class:product
