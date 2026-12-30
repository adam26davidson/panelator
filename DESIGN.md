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
---

# Panelator

## Overview

Panelator is a web editor for a low-resolution LED display. Give it the feel of a small, well-made instrument. The stepped edges, block lettering and twin bars come from the **PAN L 8 ||** logo. A tiny smiling board icon adds character beside a device name. Leave enough space around the preview for the artwork to be the first thing people notice.

**Start with Wave, Spleen, All pixel and a 2 CSS px virtual pixel (VP).** Offer Loop in the same interface. The editor owns the controls and surrounding frame. The user owns the content, fonts and colors of the LED canvas.

## Colors

Wave pairs a plum page with raised aubergine surfaces, mint selections and lavender actions. Loop pairs warm ivory with deep green and apricot. Both themes use the same roles.

| Role | Where it belongs |
| --- | --- |
| `paper`, `surface`, `soft` | Page, cards and fields, then recessed areas and secondary buttons |
| `ink`, `muted` | Main text, then supporting text and inactive options |
| `primary` with `paper` text | Current selection, active switch track and filled brightness segments |
| `accent` with `on-accent` text | The main action, such as **Apply changes** |
| `frame`, `edge`, `rule` | Card perimeter and base, input outlines, then quiet separators |
| `focus`, `connected`, `danger` | Keyboard focus, positive status, then errors and destructive actions |
| `tint`, `bezel` | Highlighted notice and the dark surround of the physical display |

**Theme switching.** The base component tokens describe Wave. In Loop, merge the matching `-loop` color overrides onto each base component. For example, `segment-selected-loop` replaces the fill and text of `segment-selected` while keeping its height and type. For other styles, resolve the same role under `colors.loop` or `colors.wave`. Bind all roles together, including focus, status, bezel and logo colors. A label reading **Wave** or **Loop** stays visible beside each theme icon. Respect an existing choice and use Wave on first visit. A theme change preserves editor state and the pixels on the board.

## Typography

Use [Spleen](https://github.com/fcambus/spleen) from the **8 × 16** bitmap for titles, section headings, navigation, field labels, buttons, status words and prominent numbers. Render it at 32 px for headings and readouts, and 16 px for controls. Give the page title more surrounding space than a card heading.

Use [GNU Unifont](https://unifoundry.com/unifont/index.html) at 16 px for typed values, descriptions, metadata and hints. Its lighter strokes distinguish an editable value from the label above it. Use it as the first fallback for missing Spleen glyphs, including Japanese. Load the actual bitmap-derived faces, retain their licenses and disable synthetic bold, kerning and ligatures. Keep tracking at zero except for 1 px between letters in small uppercase section markers.

The 16 px type has 1 px dots. At 32 px each dot spans 2 px. Preserve these integer scales when the layout narrows. Let text wrap before reducing its size.

## Layout

- One VP equals **2 CSS px**. Use it to size drawn details. Responsive column widths may be fractional. Browser zoom and the LED resolution are independent.
- Center a fluid workspace up to 1224 px wide. In the board editor, put the preview on the left and settings on the right, with a 24 px gap and a 1.32 to 1 width ratio. Near 1090 px bring the ratio to 1.1 to 1.
- At 1000 px and below, stack preview above settings in a column up to 760 px wide. Let navigation wrap. Reduce card padding from 28 to 18 px at 740 px and below.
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

For a framed field, fill the outer shape with `edge`, then inset a second clipped `surface` by 2 px. Keep focus indicators visible inside the clipping boundary.

## Motion & Micro-interaction

Switches snap between endpoints. A pressed button moves down one VP and returns on release. Keep its layout slot fixed. Darken a hovered action slightly in Loop and lighten it in Wave. Show the result of a change immediately in the preview. Use a short confirmation after applying a change. Honor reduced motion.

## Voice & Content Strategy

Use sentence case and concrete names. Pair a verb with the thing it changes, such as **Add widget**, **Show clock** or **Apply changes**. Distinguish a local preview from a confirmed device update. Give a clear recovery step when something goes wrong, such as “Enter a board name.” Keep the playfulness in the visuals.

## Components

### Identity and icons

Use the original recolorable 36 × 17 logo at 72 × 34 px in the header or 144 × 68 px in a larger specimen. Map its main strokes to `primary` and the twin bars to `accent`. Keep the mark intact. Draw icons on a 12 × 12 grid at 2× for a 24 px square. Use integer paths and crisp edges. Pair unfamiliar icons with a text label.

### Actions and fields

Give the main action the accent fill. Use a soft fill for **Reset** and a 2 px danger outline for **Clear**. Ask for confirmation before clearing a board and offer **Undo** where possible. Buttons are 48 px tall with 20 px horizontal padding and an 8 px icon gap.

Inputs and selects are 48 px tall including their 2 px frames. Inset text by 12 px inside the frame. Use a 4 px focus-colored inner frame on keyboard focus. For invalid input, show a danger edge and a written explanation. Keep a visible label above the value.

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

Pair **Connected** with a filled 8 px square and **Offline** with a hollow one. Show a written failure state alongside the danger color. Give keyboard users a visible 2 px focus outline or a 4 px inset ring on clipped actions.

Place a dark 12 px bezel around the preview. For a 128 × 64 board, preserve its 2 to 1 aspect ratio and use nearest-neighbor scaling. The raw pixel view and simulated LED view share the same source artwork.

## Do's and Don'ts

- Do compare both themes on the same board. The selected theme should change the surrounding interface while the artwork stays identical.
- Do test both switch positions next to a selected segment. Keep their distinct 4 px and 2 px insets.
- Do check keyboard focus, longer board names and narrow screens before shipping a control.
- Don't turn the type laboratory, grid-size comparison or sample board into product requirements.
- Don't add rounded pills, blurred shadows, decorative gradients or unrelated retro effects to the editor.
