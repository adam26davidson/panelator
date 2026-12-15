# J4 mounting-pad correction — 2026-10-04

JLC reported missed J4 mounting tabs. The corrected replacement upload was
recorded on October 9; see [manufacturing](manufacturing.md).

## Root cause and correction

Source: Bossie BX-VH3.96-NPLT drawing, rev A (`C18077853.pdf`, external),
suggested PCB layout, component side; use the 4PLT row for C18077853.
The 2.70 mm horizontal dimension runs from the end contact's centerline to
the mounting pad's **inner edge**, not its outer edge. The original generator
subtracted half the 1.50 mm pad width when it should have added it.

Coordinates below are local to contact pad 1, with the footprint at 0°:

| Feature | Original | Corrected |
|---|---:|---:|
| Left anchor center X | −1.95 mm | −3.45 mm |
| Right anchor center X | 13.83 mm | 15.33 mm |
| Anchor center spacing | 15.78 mm | 18.78 mm |
| Both anchor center Y | 5.50 mm | 5.50 mm |
| Anchor land size | 1.50 × 3.00 mm | 1.50 × 3.00 mm |

Each anchor moves outward 1.50 mm. The 1.00 mm vertical gap between contact
lands and anchor lands remains as drawn. The four 2.50 × 6.00 mm electrical
lands retain their 3.96 mm pitch and pin mapping: 1/2 HARNESS_5V, 3/4 GND.
Anchors remain unnumbered, unconnected SMD pads on copper, mask and paste.
Both corrected anchors fit within the existing courtyard.

Updated the footprint generator, library footprint and embedded J4 footprint
in the routed board. Board comparison against the pre-fix copy shows only the
two anchor coordinates and the corresponding refilled ground-zone clearances
changed. Placement and routing were not regenerated.

## Replacement files and checks

The regenerated [manufacturing package](kicad/carrier/manufacturing/) contains
the corrected `carrier-A2-gerbers.zip`, existing BOM/CPL, updated assembly notes,
assembly drawing, placement audit and SHA-256 manifest. This ZIP supersedes
the Gerbers uploaded in September; its filename is unchanged.

Validation completed:

- ERC: zero violations; electrical connectivity and power-design checks pass.
- DRC with zone refill and schematic parity: zero violations, zero unconnected
  items and zero schematic mismatches. Placement/mechanical checks pass.
- Connector checker verifies the 2.70 mm inner-edge offsets and 1.00 mm gap
  independently on both the library footprint and actual routed board, along
  with land sizes, layers, no-net anchors and electrical pin mapping.
- Exported copper, mask and paste Gerbers contain anchor centers at absolute
  KiCad X = 159.55 / 178.33 mm, Y = 127.50 mm (Gerber Y = −127.50 mm).
- BOM and draft CPL are byte-identical to the pre-fix package. All manufacturing
  output and native-source hashes match the regenerated manifest.
- Refreshed board review exports and the 1:1 connector fit-check PDF.

## JLC review still required

The screenshot alone does not establish the exact physical tab dimensions or
body-center registration of JLC's library model. This correction fixes the
documented land-pattern error; it is not confirmation of the final overlay.
Have JLC verify C18077853 and all four electrical contacts plus both mounting
tabs against the corrected Gerbers before approving assembly.

The J4 CPL center remains provisional at local (5.94, 2.15) mm. Do not infer a
new placement offset from screenshot pixels. The replacement order must also
reapply the September 30 preview rotation adjustments: J1/J2 90°,
U1/U2/U3 90° clockwise, U4/U5 180°. These are recorded adjustments, not absolute
CPL angles; confirm each overlay. Retain manual placement confirmation.
