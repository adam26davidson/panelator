---
version: "alpha"
name: Panelator
description: "All-pixel web controls for a customizable LED panel. Wave is the default theme. Loop is the light theme."
colors:
  wave:
    primary: "#B4E5CE"
    accent: "#C0A2E3"
    on-accent: "#26162D"
    paper: "#261E32"
    surface: "#352842"
    soft: "#453854"
    ink: "#F7F1FF"
    muted: "#C8BBD3"
    frame: "#9385AB"
    edge: "#A995BD"
    rule: "#5D506F"
    focus: "#FFE19B"
    connected: "#9FE2B8"
    danger: "#FFA39B"
    tint: "#53406B"
    bezel: "#1B1323"
    action-hover: "#CEB3EF"
    warning: "#F5C26B"
    backdrop: "#000000B8"
    panel-off: "#000000"
    select: "#FFD166"
    placement: "#E9EDF2"
    hatch: "#606A7A"
  loop:
    primary: "#1C4F45"
    accent: "#FF8F5E"
    on-accent: "#29231E"
    paper: "#F6F1E6"
    surface: "#FFFCF5"
    soft: "#E4E9D9"
    ink: "#163E37"
    muted: "#516A61"
    frame: "#658579"
    edge: "#698478"
    rule: "#C5CBB9"
    focus: "#3B53BD"
    connected: "#1B6C51"
    danger: "#AA3829"
    tint: "#FFE1C9"
    bezel: "#132B26"
    action-hover: "#F27F50"
    warning: "#824900"
    backdrop: "#000000B8"
    panel-off: "#000000"
    select: "#FFD166"
    placement: "#E9EDF2"
    hatch: "#606A7A"
typography:
  title:
    fontFamily: "Spleen"
    fontSize: 32px
    fontWeight: 400
    lineHeight: 1.22
    letterSpacing: 0px
  heading:
    fontFamily: "Spleen"
    fontSize: 32px
    fontWeight: 400
    lineHeight: 1.3
    letterSpacing: 0px
  label:
    fontFamily: "Spleen"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  navigation:
    fontFamily: "Spleen"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body:
    fontFamily: "GNU Unifont"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  value:
    fontFamily: "GNU Unifont"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
rounded:
  square: 0px
spacing:
  vp: 2px
  focus-band: 2px
  focus-gap: 2px
  group-gap: 20px
  row-gap: 8px
  inspector-width: 384px
  layers-width: 280px
  editor-max: 1376px
  dialog-max: 520px
  editor-tablet: 720px
  editor-desktop: 1200px
  settings-compact: 740px
  settings-stack: 1000px
  settings-narrow: 1090px
  overlay-keyline: 1px
  cut: 4px
  card-depth: 4px
  selection-inset: 2px
  switch-inset: 4px
  switch-thumb: 24px
  switch-width: 56px
  switch-height: 32px
  icon: 24px
  control: 48px
  target: 44px
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  gutter: 24px
  card: 28px
  compact-card: 18px
  content-max: 1224px
motion:
  snap:
    duration: 0ms
    delay: 0ms
    timingFunction: "linear"
components:
  page:
    backgroundColor: "{colors.wave.paper}"
    textColor: "{colors.wave.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.square}"
  card:
    backgroundColor: "{colors.wave.surface}"
    textColor: "{colors.wave.ink}"
    rounded: "{rounded.square}"
    padding: "{spacing.card}"
  button-primary:
    backgroundColor: "{colors.wave.accent}"
    textColor: "{colors.wave.on-accent}"
    typography: "{typography.label}"
    rounded: "{rounded.square}"
    height: "{spacing.control}"
  button-secondary:
    backgroundColor: "{colors.wave.soft}"
    textColor: "{colors.wave.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.square}"
    height: "{spacing.control}"
  button-destructive:
    backgroundColor: "{colors.wave.surface}"
    textColor: "{colors.wave.danger}"
    typography: "{typography.label}"
    rounded: "{rounded.square}"
    height: "{spacing.control}"
  field:
    backgroundColor: "{colors.wave.surface}"
    textColor: "{colors.wave.ink}"
    typography: "{typography.value}"
    rounded: "{rounded.square}"
    height: "{spacing.control}"
  hint:
    backgroundColor: "{colors.wave.surface}"
    textColor: "{colors.wave.muted}"
    typography: "{typography.value}"
    rounded: "{rounded.square}"
  segmented-control:
    backgroundColor: "{colors.wave.soft}"
    textColor: "{colors.wave.muted}"
    typography: "{typography.navigation}"
    rounded: "{rounded.square}"
    height: "{spacing.control}"
    padding: "{spacing.selection-inset}"
  segment-selected:
    backgroundColor: "{colors.wave.primary}"
    textColor: "{colors.wave.paper}"
    typography: "{typography.navigation}"
    rounded: "{rounded.square}"
    height: "{spacing.target}"
  switch-on:
    backgroundColor: "{colors.wave.primary}"
    rounded: "{rounded.square}"
    width: "{spacing.switch-width}"
    height: "{spacing.switch-height}"
    padding: "{spacing.switch-inset}"
  switch-off:
    backgroundColor: "{colors.wave.muted}"
    rounded: "{rounded.square}"
    width: "{spacing.switch-width}"
    height: "{spacing.switch-height}"
    padding: "{spacing.switch-inset}"
  switch-thumb:
    backgroundColor: "{colors.wave.surface}"
    rounded: "{rounded.square}"
    size: "{spacing.switch-thumb}"
  icon:
    rounded: "{rounded.square}"
    size: "{spacing.icon}"
  preview-frame:
    backgroundColor: "{colors.wave.bezel}"
    rounded: "{rounded.square}"
    padding: "{spacing.md}"
  card-frame:
    backgroundColor: "{colors.wave.frame}"
    rounded: "{rounded.square}"
  input-frame:
    backgroundColor: "{colors.wave.edge}"
    rounded: "{rounded.square}"
  divider:
    backgroundColor: "{colors.wave.rule}"
    rounded: "{rounded.square}"
    height: "{spacing.vp}"
  focus-ring:
    backgroundColor: "{colors.wave.focus}"
    size: "{spacing.focus-band}"
    rounded: "{rounded.square}"
  status-connected:
    backgroundColor: "{colors.wave.surface}"
    textColor: "{colors.wave.connected}"
    typography: "{typography.navigation}"
    rounded: "{rounded.square}"
  notice:
    backgroundColor: "{colors.wave.tint}"
    textColor: "{colors.wave.ink}"
    typography: "{typography.value}"
    rounded: "{rounded.square}"
  button-primary-hover:
    backgroundColor: "{colors.wave.action-hover}"
    textColor: "{colors.wave.on-accent}"
  control-disabled:
    backgroundColor: "{colors.wave.soft}"
    textColor: "{colors.wave.muted}"
    typography: "{typography.label}"
  status-warning:
    backgroundColor: "{colors.wave.surface}"
    textColor: "{colors.wave.warning}"
    typography: "{typography.navigation}"
  field-error:
    backgroundColor: "{colors.wave.surface}"
    textColor: "{colors.wave.danger}"
    typography: "{typography.value}"
  focus-separator:
    backgroundColor: "{colors.wave.surface}"
    size: "{spacing.focus-gap}"
  dialog-backdrop:
    backgroundColor: "{colors.wave.backdrop}"
  panel-base:
    backgroundColor: "{colors.wave.panel-off}"
  selected-placement-outline:
    backgroundColor: "{colors.wave.select}"
  placement-outline:
    backgroundColor: "{colors.wave.placement}"
  missing-preview-stripe:
    backgroundColor: "{colors.wave.hatch}"
  page-loop:
    backgroundColor: "{colors.loop.paper}"
    textColor: "{colors.loop.ink}"
  card-loop:
    backgroundColor: "{colors.loop.surface}"
    textColor: "{colors.loop.ink}"
  button-primary-loop:
    backgroundColor: "{colors.loop.accent}"
    textColor: "{colors.loop.on-accent}"
  button-secondary-loop:
    backgroundColor: "{colors.loop.soft}"
    textColor: "{colors.loop.ink}"
  button-destructive-loop:
    backgroundColor: "{colors.loop.surface}"
    textColor: "{colors.loop.danger}"
  field-loop:
    backgroundColor: "{colors.loop.surface}"
    textColor: "{colors.loop.ink}"
  hint-loop:
    backgroundColor: "{colors.loop.surface}"
    textColor: "{colors.loop.muted}"
  segmented-control-loop:
    backgroundColor: "{colors.loop.soft}"
    textColor: "{colors.loop.muted}"
  segment-selected-loop:
    backgroundColor: "{colors.loop.primary}"
    textColor: "{colors.loop.paper}"
  switch-on-loop:
    backgroundColor: "{colors.loop.primary}"
  switch-off-loop:
    backgroundColor: "{colors.loop.muted}"
  switch-thumb-loop:
    backgroundColor: "{colors.loop.surface}"
  preview-frame-loop:
    backgroundColor: "{colors.loop.bezel}"
  card-frame-loop:
    backgroundColor: "{colors.loop.frame}"
  input-frame-loop:
    backgroundColor: "{colors.loop.edge}"
  divider-loop:
    backgroundColor: "{colors.loop.rule}"
  focus-ring-loop:
    backgroundColor: "{colors.loop.focus}"
  status-connected-loop:
    backgroundColor: "{colors.loop.surface}"
    textColor: "{colors.loop.connected}"
  notice-loop:
    backgroundColor: "{colors.loop.tint}"
    textColor: "{colors.loop.ink}"
  button-primary-hover-loop:
    backgroundColor: "{colors.loop.action-hover}"
    textColor: "{colors.loop.on-accent}"
  control-disabled-loop:
    backgroundColor: "{colors.loop.soft}"
    textColor: "{colors.loop.muted}"
  status-warning-loop:
    backgroundColor: "{colors.loop.surface}"
    textColor: "{colors.loop.warning}"
  field-error-loop:
    backgroundColor: "{colors.loop.surface}"
    textColor: "{colors.loop.danger}"
  focus-separator-loop:
    backgroundColor: "{colors.loop.surface}"
  dialog-backdrop-loop:
    backgroundColor: "{colors.loop.backdrop}"
  panel-base-loop:
    backgroundColor: "{colors.loop.panel-off}"
  selected-placement-outline-loop:
    backgroundColor: "{colors.loop.select}"
  placement-outline-loop:
    backgroundColor: "{colors.loop.placement}"
  missing-preview-stripe-loop:
    backgroundColor: "{colors.loop.hatch}"
---

# Panelator

## Overview

Panelator is a web editor for a low-resolution LED display. Give it the feel of a small, well-made instrument. The stepped edges, block lettering and twin bars come from the **PAN L 8 ||** logo. A tiny smiling board icon adds character beside a device name. Leave enough space around the preview for the artwork to be the first thing people notice.

**Start with Wave, Spleen, All pixel and a 2 CSS px virtual pixel (VP).** Offer Loop in the same interface. The editor owns the controls and surrounding frame. The user owns the content, fonts and colors of the LED canvas.

**Scope.** The original Wave and Loop colors, type pairing, stepped shapes and control measurements come from the approved study. The additional interaction colors, editor treatments, entrance guidance and optional widget palettes are proposals for review. Adopt visual changes through the screen specifications and renders described by [ADR 0037](docs/decisions/0037-landed-design-changes-through-a-new-spec.md). Earlier designs still govern screens outside each revision.

## Colors

Wave pairs a plum page with raised aubergine surfaces, mint selections and lavender actions. Loop pairs warm ivory with deep green and apricot. Both themes use the same roles.

| Role | Where it belongs |
| --- | --- |
| `paper`, `surface`, `soft` | Page, cards and fields, then recessed areas and secondary buttons |
| `ink`, `muted` | Main text, then supporting text and inactive options |
| `primary` with `paper` text | Current selection, active switch track and filled brightness segments |
| `accent` or `action-hover` with `on-accent` text | Main action at rest or on hover, such as **Apply changes** |
| `frame`, `edge`, `rule` | Card perimeter and base, input outlines, then quiet separators |
| `focus`, `connected`, `warning`, `danger` | Keyboard focus, positive status, caution, then failure or destructive action |
| `tint`, `backdrop`, `bezel` | Highlighted notice, modal scrim, then the dark surround of the display |
| `panel-off`, `select`, `placement`, `hatch` | Unlit LED, selected and unselected canvas outlines, then stripes for a missing preview |

**Theme switching.** The base component tokens describe Wave. In Loop, merge the matching `-loop` color overrides onto each base component. For example, `segment-selected-loop` replaces the fill and text of `segment-selected` while keeping its height and type. For other styles, resolve the same role under `colors.loop` or `colors.wave`. Bind all roles together, including focus, status, bezel and logo colors. A label reading **Wave** or **Loop** stays visible beside each theme icon. Respect an existing choice and use Wave on first visit. Remember the preference separately from the LED/raw display setting. A theme change preserves editor state and the pixels on the board.

**Review color by use.** A selection answers “Which one?” and an action answers “What happens next?” Give the selected segment `primary` and the main command `accent`, even where the previous UI shared one color. Keep the four panel roles identical in both themes. Use `primary` for selected layer rows in the inspector and `select` for handles over the artwork.

Aim for at least 4.5:1 for 16 px text and 3:1 for large text, essential control boundaries and focus indicators against their adjacent colors. Reserve `rule` for decoration. In Loop the apricot fill has only 2.19:1 against the card. Where the boundary conveys the control’s shape, use a 2 px inset `on-accent` edge. Keep muted text fully opaque on `soft` (4.73:1 in Loop).

## Typography

Use [Spleen](https://github.com/fcambus/spleen) from the **8 × 16** bitmap for titles, section headings, navigation, field labels, buttons, status words and prominent numbers. Render it at 32 px for headings and readouts, and 16 px for controls. Give the page title more surrounding space than a card heading.

Use [GNU Unifont](https://unifoundry.com/unifont/index.html) at 16 px for typed values, descriptions, metadata and hints. Its lighter strokes distinguish an editable value from the label above it. Use it as the first fallback for missing Spleen glyphs, including Japanese. Bundle the bitmap-derived faces locally for both the app and design renderer, retain their licenses and disable synthetic bold, kerning and ligatures. Keep tracking at zero except for 1 px between letters in small uppercase section markers.

The 16 px type has 1 px dots. At 32 px each dot spans 2 px. Preserve these integer scales when the layout narrows. Let text wrap before reducing its size. Use 16 px Spleen to name inspector groups and align Unifont values in a column. Keep a log timestamp quiet, a severity word prominent and the message easy to scan. Use the 32 px scale for the screen title or a key readout. Repeating that size on each row makes all controls compete for attention.

## Layout

- One VP equals **2 CSS px**. Use it to size drawn details. Responsive column widths may be fractional. Browser zoom and the LED resolution are independent.
- In a settings view with a preview, center a workspace up to 1224 px wide. Put the preview on the left and settings on the right, with a 24 px gap and a 1.32 to 1 width ratio. At 1090 px and below bring the ratio to 1.1 to 1.
- In this same view, stack the preview above settings at 1000 px and below, in a column up to 760 px wide. Let navigation wrap. Reduce card padding from 28 to 18 px at 740 px and below.
- Preserve the screen editor’s existing layout. Use a workspace up to 1376 px wide with a 384 px inspector column from 1200 px. At 720–1199 px place the 280 px layer list beside the inspector below the panel. Below 720 px stack them in reading order. These thresholds describe different layouts. Keep each scoped to its own screen.
- Leave 8 px between a label and its field, 20 px between settings and 12 px between actions. Align primary actions to the trailing edge. Give interactive targets at least 44 px of height, even around the 32 px switch.

## Elevation & Depth

Draw cards and dialogs with a 2 px solid `frame` edge. Add a 4 px strip of the same color below the face for a total bottom edge of 6 px. Keep fields and buttons flat. Use filled areas and crisp outlines for emphasis. Reserve glow and other simulated light effects for the LED preview.

## Shapes

Cut a **4 × 4 px square (2 × 2 VP)** from the upper-left and lower-right corners. Leave the other two corners square. Apply the same cut to cards, buttons, inputs, selected segments, switch tracks and thumbs. The radius is zero. A diagonal bevel loses the pixel step.

```css
.pixel-shape {
  --cut: 4px;
  --far: calc(100% - var(--cut));
  clip-path: polygon(
    0 var(--cut), var(--cut) var(--cut), var(--cut) 0,
    100% 0, 100% var(--far), var(--far) var(--far),
    var(--far) 100%, 0 100%
  );
}
```

For a framed field, fill the outer shape with `edge`, then inset a second clipped `surface` by 2 px. Place the clip on the painted element. Leave room on the focusable wrapper for an uninterrupted focus indicator.

## Motion & Micro-interaction

Switches snap between endpoints. A pressed button moves down one VP and returns on release. Keep its layout slot fixed. On hover, change only the primary button fill to `action-hover`. Keep its `on-accent` label steady. Show the result of a change immediately in the preview. Use a short confirmation after applying a change. Honor reduced motion.

### Logo entrances

Use the static [SVG](assets/brand/panelator/logo.svg) in persistent navigation. For an explicit introduction or replay, choose one of the six entrances in the [manifest](assets/brand/panelator/manifest.json). Play once and hold the final mark. Avoid replaying an entrance on routine navigation, theme changes and saves. Show the still immediately for reduced motion. Keep the interface usable throughout.

Both the SVG and JSON use the same 36 × 17 artwork. In the web UI, map the logo’s local `primary` to the theme’s `primary`, `secondary` to `accent` and `background` to transparent on the host surface. Inline the SVG for CSS recoloring. For animations, replace the whole frame, preserve duplicate frames and use each file’s `frameDurationMs`. The [asset format](assets/brand/panelator/FORMAT.md) defines timing and color roles. A board player would resolve its own palette and playback policy.

## Voice & Content Strategy

Use sentence case and concrete names. Pair a verb with the thing it changes, such as **Add widget**, **Show clock** or **Apply changes**. Distinguish a local preview from a confirmed device update. Give a clear recovery step when something goes wrong, such as “Enter a board name.” Keep the playfulness in the visuals.

Use **Sent to the board** when Apply reports a successful push. Only claim that the board is displaying a frame when the device confirms it. If the board is offline, say **Applied · Board offline** and explain that the board will receive the screen on reconnect. When a save fails, tell people whether the draft was kept. In an empty layer list, offer a single **Add widget** action. Reserve **Retry** for failed requests.

## Components

### Identity and icons

Use the original recolorable 36 × 17 logo at 72 × 34 px in the header or 144 × 68 px in a larger specimen. Map its main strokes to `primary` and the twin bars to `accent`. Keep the mark intact. Draw icons on a 12 × 12 grid at 2× for a 24 px square. Use integer paths and crisp edges. Pair unfamiliar icons with a text label.

### Actions and fields

Give one main action in each decision group the accent fill. Keep local actions quieter than the command that applies the draft. Use a soft fill for **Reset** and a 2 px danger outline for **Clear**. Ask for confirmation before clearing a board and offer **Undo** where possible. Buttons are 48 px tall with 20 px horizontal padding and an 8 px icon gap.

Inputs and selects are 48 px tall including their 2 px frames. Inset text by 12 px inside the frame. Use a 4 px focus-colored inner frame on keyboard focus. For invalid input, show a danger edge and a written explanation. Keep a visible label above the value. Link the explanation to the field, retain its current value and keep the error visible during keyboard focus.

### Focus, availability and feedback

- **Focus.** For a filled button or selected segment, draw a 2 px `focus` stripe beside a 2 px `surface` separator. For example, paint an external 2 px surface gap followed by a 2 px focus outline on an unclipped wrapper. Where the ring must fit inside the control, reserve the same 4 px inside its edge. Direct focus against a selected fill gives only 1.10:1 in Wave and 1.40:1 in Loop. Against the separator the ratios are 10.76:1 and 6.49:1. Keep focus distinct from selection and support forced colors.
- **Disabled.** Use `muted` on `soft`, remove hover and press feedback and expose the disabled state semantically. State what would enable the action beside the group. While saving, keep the command’s width, announce progress and prevent duplicate submissions.
- **Warning and failure.** Pair a warning label with `warning` for a recoverable condition such as **No preview**. Use `danger` for an invalid value or failed action. Attach the message to the affected field or layer. Keep a counted summary near the save controls when multiple layers need attention.
- **Confirmation.** A destructive dialog uses a `surface` face over `backdrop`, up to 520 px wide. Name the affected board and consequence. Start focus on the confirmation field or **Cancel**, trap focus while open and restore it to the trigger on dismissal.

### Selection and switches

| Detail | Segmented control | Switch |
| --- | --- | --- |
| Outer size | 48 px high, width follows labels | 56 × 32 px |
| Inset | 2 px (1 VP) | **4 px (2 VP)** |
| Moving or selected shape | 44 px high, 12 px horizontal padding | **24 × 24 px** |
| Corner cuts | 4 × 4 px on both shapes | 4 × 4 px on both shapes |

Use a segmented control for one choice among named alternatives. Set the track to `soft` with a 2 px gap between options. Fill the selected segment with `primary`. Use radio-group semantics and arrow keys.

Use a switch for a binary setting. The extra space around the thumb keeps its silhouette visible. Use a `surface` thumb on a `muted` track when off and a `primary` track when on. In left-to-right layouts the thumb starts at (4, 4) and ends at (28, 4) in CSS px relative to the track. Travel is 24 px. Make the label clickable and support Space.

### Brightness, status and preview

Show 20 brightness segments with 2 px gaps and a numeric percentage. Each keyboard step changes brightness by 5 percentage points. Use a 12 × 24 px accent handle with a 2 px ink outline. Keep the range input accessible across the track.

Pair **Connected** with a filled 8 px square and **Offline** with a hollow one. Show a written failure state alongside the danger color. Use **Connection unknown** when the state cannot be established.

Place a dark 12 px bezel around the preview. Read the actual board dimensions from the device configuration. Measure the drawable area after padding, bezel and borders. Fit the largest whole CSS-pixel scale per LED and allow local scrolling at 1× when necessary. Use nearest-neighbor scaling in raw mode. The simulated LED view shares the same source artwork.

### Screen editor

Keep the preview dominant. Group **Layers**, selected widget settings and diagnostics by task. Use 8 px within a group and 20 px between groups. Reserve the card base for major regions. Nested fields need alignment and spacing, with a divider only where grouping is otherwise ambiguous. Keep the selected layer name visible when editing. Wrap long values and contain scrolling within the log or canvas.

On the canvas, draw a solid 2 px `select` outline and a square resize handle around the selected placement. Use a 1 px `panel-off` keyline on either side and test the outline on both bright and dark artwork. This fine overlay is independent of the 2 px control grid. Use dashed `placement` outlines elsewhere. When a preview is missing, hatch the region and label its layer. Keep all editor marks out of saved frames and device output.

### Stock widgets

The [built-in widgets](docs/product-spec.md#11-built-in-widgets-v0) share the editor’s bitmap lettering and clear hierarchy. **Inside a widget, one pixel is one LED.** Use integer positions and the dimensions of the assigned layer. Leave room for the main value before adding an accent, label or icon. Keep the editor’s bevels, cutouts, focus rings and branding outside the artwork.

| Widget | Priority at native size |
| --- | --- |
| [Clock](specs/216-first-builtin-widget/design/flow.md) | Keep the current white time and amber date on black. Try Spleen 8 × 16 and 5 × 8. As space runs out, drop the date, then seconds, then the AM/PM marker. At 25 × 8 keep the five time glyphs. |
| [Image or GIF](specs/384-builtin-image-widget/design/flow.md) | Preserve the supplied frame and fit. Keep the existing missing-image mark. Add no decorative frame, tint or overlay. |
| Plain text proposal | Give the message the full width. Fit or wrap at whole glyph boundaries before offering motion. |
| Transit proposal | Fix the route at the left and align minutes at the right. Shorten the destination first. Distinguish stale data from no upcoming departures. |
| Calendar proposal | Lead with the next start time, then the event name. Keep an empty calendar distinct from a failed refresh. |

**Optional color studies for first-party text widgets.** Try a mint value with lavender detail for Wave and an ivory value with apricot detail for Loop, both on black. A panel palette is an explicit widget or board choice. Keep the current defaults until a widget spec changes them. Switching the editor theme must leave frame bytes untouched. User images and third-party widgets keep their own colors.

Review new widgets at their declared minimum and default sizes against black and a busy image. Check raw pixels first, then the LED simulation. For proposed changes, compare the approved frames with the [conformance fixtures](sdk/conformance/golden/). Update golden frames only when a widget spec intentionally changes its output. Check physical readability separately.

## Do's and Don'ts

- Do compare both themes on the same board. The selected theme should change the surrounding interface while the artwork stays identical.
- Do test both switch positions next to a selected segment. Keep their distinct 4 px and 2 px insets.
- Do review both themes at 390 × 844, 820 × 1180 and 1440 × 900. Check long board names, missing glyphs, empty and failed states, and a keyboard pass through the selected and unselected options.
- Do compare the app and design-stage token values against this file. Check actual font loading in both renderers, including Japanese fallback. Test focus on filled controls and selection over light and dark artwork.
- Don't turn the type laboratory, grid-size comparison or sample board into product requirements.
- Don't add rounded pills, blurred shadows, decorative gradients or unrelated retro effects to the editor.
