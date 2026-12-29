# Panelator pixel assets

Version 1 · 36 × 17 logo family

Use `logo.json` for the static mark, or choose an entrance from `manifest.json`. Both use the same pixel format. Each number in a frame selects a **color role**. The design system supplies the colors, so a change of theme leaves the artwork and timing intact.

## Read a pixel

Read `frames[frame][y][x]` with zero-based indices. Look up that number in `roles`, then resolve the role against the chosen palette.

| Index | Role | Meaning in the static mark |
| ---: | --- | --- |
| 0 | `background` | Negative space and counters inside the glyphs |
| 1 | `primary` | PAN, L and 8 |
| 2 | `secondary` | The two logical OR bars |

For example, the top row of the static logo starts with 31 background cells. At `frames[0][0][31]` the value is `2`, so the left bar uses `secondary`. Motion can use the same role for a cursor, highlight or moving dot.

A complete miniature example shows how the format works. This 3 × 2 example is for illustration.

```json
{
  "format": "panelator-pixels",
  "version": 1,
  "width": 3,
  "height": 2,
  "roles": ["background", "primary", "secondary"],
  "frameDurationMs": 20,
  "frames": [
    [[1, 0, 0], [1, 0, 2]],
    [[1, 0, 2], [1, 0, 2]]
  ]
}
```

To make a still, keep just one frame inside the outer array and set `frameDurationMs` to `null`.

## Contract

| Field | Rule |
| --- | --- |
| `format` | Exactly `"panelator-pixels"` |
| `version` | Integer `1`. Reject unsupported versions before decoding. |
| `width`, `height` | Positive integers in logical pixels. Every file in this logo family uses 36 and 17. |
| `roles` | Exactly `["background", "primary", "secondary"]` in that order. |
| `frameDurationMs` | A still uses `null`. An animation uses a positive integer number of milliseconds per frame. |
| `frames` | An array of complete frames, one for a still or at least two for an animation. Each frame contains exactly `height` rows, each with exactly `width` integers in the range 0–2. |

Coordinates start at the upper left. Move right as `x` increases and down as `y` increases. Every frame replaces the previous one, including all background pixels. This matters when an object moves across a transparent surface. Clear the previous artwork before drawing the new frame.

In an animation, frame zero starts at time zero. Display frame `floor(elapsedMs / frameDurationMs)` until the duration `frames.length × frameDurationMs` is reached. For an entrance, hold the last frame or switch to the static mark. They are identical here. Duplicate frames represent deliberate timing. Preserve them when editing.

Scaling, brightness, gamma, looping, startup rotation and display duration after playback belong to the consumer. Use nearest-neighbor sampling at integer scales to preserve the grid. For reduced motion, select the static asset directly.

## Color roles and themes

`palettes.json` contains three optional examples. Each named palette provides all three roles. Color values are sRGB strings in `#RRGGBB` form. Only `background` may be `null`, meaning transparent on a composited surface or unlit on an LED panel. A numeric zero in a frame always selects the background role, even if the chosen background is a visible color.

| Palette | Background | Primary | Secondary | Intended use |
| --- | --- | --- | --- | --- |
| `original` | Transparent | `#1C4F45` | `#FF8F5E` | Original artwork on a light surface |
| `panel` | `#000000` | `#1C4F45` | `#FF8F5E` | Reproduce the original RGB exports |
| `dark` | `#0C1618` | `#409F89` | `#FF8F5E` | Brighter green for a dark surface |

Treat these three roles as local to the mark. A future design system can map them to tokens such as `brand.logo.primary`, `brand.logo.secondary` and `brand.logo.background`. This lets the logo keep its identity when the application's button or surface colors change.

## Recoloring the static SVG

[`logo.svg`](./logo.svg) is the vector version of [`logo.json`](./logo.json). Its 36 × 17 viewBox uses one unit per logical pixel. The default mark uses the original green and orange on a transparent background.

For live theming, inline the SVG and set these CSS custom properties on the SVG or a parent. Each instance can use a different palette.

```css
.dark-surface {
  --panelator-primary: #409F89;
  --panelator-secondary: #FF8F5E;
  --panelator-background: #0C1618;
}
```

Set `--panelator-background` to `none` for transparency. Each omitted property falls back to the corresponding group’s `fill` unless inherited from an ancestor. Use `currentColor` for both foreground properties to make a one-color mark that follows the text color.

An external SVG loaded with `<img>` or as a CSS background does not inherit the page's custom properties. For a permanent recolor, edit the `fill` attribute on the groups marked `data-role="primary"`, `data-role="secondary"` and `data-role="background"` in the SVG file. The default fills also work in vector tools without CSS variable support.

## Catalog

All paths in `manifest.json` are relative to that file. Its `logo` field names the JSON still and `logoSvg` names its vector equivalent. Each entry in `entrances` contains a stable `id`, a display `name` and a relative `file`. The order below is the suggested rotation order. No playback state is stored in the assets.

| File | Frames | Duration |
| --- | ---: | ---: |
| `logo.json` | 1 | Still |
| `printhead.json` | 60 | 1.20 s |
| `decode.json` | 134 | 2.68 s |
| `circuit-trace.json` | 63 | 1.26 s |
| `next-minute.json` | 120 | 2.40 s |
| `drag-and-drop.json` | 164 | 3.28 s |
| `pixel-rain.json` | 76 | 1.52 s |

## Validation and future export

Validate JSON artwork against `pixel-asset.schema.json` and palette collections against `palettes.schema.json` using JSON Schema Draft 2020-12. Also check the row and column counts against the asset dimensions. For this family, check that every entrance has the same dimensions, role order and final frame as `logo.json`.

JSON is the editable source. A later firmware build can pack four palette indices per byte at two bits per cell. Each 36 × 17 frame then takes 153 bytes. All 617 animation frames together take 94,401 bytes before metadata or compression. Colors can still be resolved at draw time.
