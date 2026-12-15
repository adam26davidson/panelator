# A2 pre-production review — hold for assembler confirmation

**No production approval.** The September 30 assembly preview missed J4's
mounting tabs. The predecessor's October 9 log records cancellation/refund of
the original assembly, a linked corrected upload and a return to checkout.
That is history, not a live payment, stock or placement check. Check the existing
order before starting another. Never pay twice or approve from a prior preview.

## What was checked locally

- KiCad 10.0.9 rerun against the recovered 10.0.6 project: zero reported ERC
  and DRC violations, zero unconnected items and zero schematic parity issues.
  See [ERC](kicad/carrier/review/erc.rpt) and [DRC](kicad/carrier/review/placement-drc.json)
  for ignored categories, including footprint filters. This does not certify fit.
- Checked all 14 Panelator GPIO paths through both translators and R1–R14,
  the six power domains, supervisor, OE bias, current limit, pad nets and
  connector geometry. [Electrical review](electrical-review.md) records limits.
  Panelator lacked the predecessor's startup guard: U5 can mask the one-time
  FM6126A initialization. The shared firmware now waits 500 ms before starting
  the panel. Verify on cold start with real hardware; there is no feedback from U5.
- [Routing](routing.md): two ground pours, not a dedicated reference plane.
  PANEL_CLK runs about 54 mm from the resistor to J3, including one via and
  about 51 mm on the back. The raster clock's edge quality and the ribbon's
  two ground returns need a scope check at the panel; 33 Ω is a starting value.
- All three native and eight generated file hashes in the [manifest](kicad/carrier/manufacturing/manifest.json)
  matched. A fresh export reproduced the BOM, CPL, audit and notes byte for
  byte, and all nine plots and both drills excluding generator/date headers.
  No independent copy of the assembler's final library placement is in Git.

## Before payment or file release

1. Compare the live job to the [package](kicad/carrier/manufacturing/). The
   corrected ZIP has the **same name** as the rejected one. Download and hash
   the submitted originals where available. If reprocessed, inspect the actual
   CAM geometry. Only these three files are upload inputs:

   | File | SHA-256 (October 4 corrected set) |
   |---|---|
   | `carrier-A2-gerbers.zip` | `6994e29a3b1ecb9c8d2805904b90d547791fe418d063f63815dca0569d337aa6` |
   | `carrier-A2-bom.csv` | `19acad3868e7cffd1b12e0e397c1ff1c3ffa0f395af7b4872a1e4ab8d35e8559` |
   | `carrier-A2-cpl-DRAFT.csv` | `ca6a499821f846a7e111158949a8dc4f7f859671493030f02533e7289393a8ed` |

2. Check FR4, 90 × 70 mm, two layers, 1.6 mm, 1 oz, green/white, lead-free
   HASL, tented vias and electrical test. Preserve antenna notch, four 3.2 mm
   NPTH on the 80 × 45 mm grid, and 140 plated holes (82 vias, 42 socket,
   16 header). Review extra tooling locations and check [1:1 fit](placement.md),
   including underside leads, plug height, mounting hardware, antenna and USB.
   The September render omits J4 and F1 and predates the pad correction.
3. Confirm quantity (previous plan: **five fabricated total, two assembled**),
   top side, all 52 placements, 16 exact sourcing lines, stock and installed
   through-hole connectors. No substitutions without renewed review. Confirm
   socket process limits and **written acceptance of J3's 220 °C / 10 s maximum**;
   a hand-solder fee alone is not evidence. Send [assembly notes](assembly-notes.md).
   Review landed cost and get owner approval. Require manual placement approval;
   disable automatic approval. Recheck settings after any upload.
4. Check the actual unpowered harness and pin-for-pin IDC ribbon by continuity.
   Do not infer J4 polarity from wire colors alone. The BOM does not include
   the devkit, ribbon, harness, panel or mounting hardware.

## Final placement sign-off

Compare the assembler's final top view with [pad coordinates](kicad/carrier/manufacturing/placement-audit.csv)
and [assembly drawing](kicad/carrier/manufacturing/assembly-top.pdf). Absolute
coordinates below use KiCad **Y down**; the CPL negates Y. Do not mirror the board.
The seven previous preview adjustments were **relative**, not angles to blindly
apply again: J1/J2 and U1/U2/U3 clockwise 90°, U4/U5 180°. Re-upload can reset them.

| Item | Required evidence, component side with antenna notch up |
|---|---|
| J1/J2 | Two vertical 21-way sockets, centers 25.40 mm apart, pin 1 at top; USB end down. |
| J3 | **C3406**, 2×8 despite listing ambiguity; pin 1 lower left at (155,108), key toward lower odd row. Check [replacement drawing notes](j3-replacement.md). |
| J4 | **C18077853**; have engineering overlay all four feet and **both anchors** on copper, mask and paste. Feet X 163/166.96/170.92/174.88 at Y 122, +5/+5/GND/GND left to right. Anchors X 159.55 and 178.33 at Y 127.50, **18.78 mm apart**, not 15.78. Body center (168.94,124.15) provisional. See [correction](j4-correction.md). |
| U1–U5, D1 | IC pin 1 upper left on each footprint; verify actual package marks, particularly SC-70 vs SOT-23. D1 band left on pad 1. |
| Remaining parts | Match all passives and F1 to the BOM, especially 27 kΩ R30, 33 Ω series vs 10 kΩ biases. No placements on TP1–TP5 or H1–H4. |

Save the final overlay and process answers privately against this package. If
any item differs or cannot be seen, request clarification rather than approving.

## Prototype acceptance, before a larger run

Inspect solder, bridges, orientation and connector retention unpowered. Check
rails for shorts, seating, polarity and common ground. Start with a current-limited
5 V bench supply, no USB, no devkit or panel; check TP1/TP2 and OE bias. Power
off before fitting the devkit and connecting both branches and ribbon. Check
TP1–TP5 during boot/reset and Wi-Fi, regulator headroom, current, inrush and
temperatures against the [provisional envelope](electrical-review.md). Verify
blanking, stable patterns, GPIO48 behavior and recovery on the actual panel.
Test USB separately with panel off and J4 unplugged; confirm no back-power.
Never test a short on the 15 A harness. A broken panel power branch can still
allow signal backfeed. Record measurements, not just a successful boot.

## Reproduction

Run `python3 hardware/carrier/tools/verify_a2.py` from the repository root.
This works in a temporary directory. In contrast, `export_manufacturing.py`
refills and saves the board and replaces the package. Only run it deliberately
on a new revision. Never regenerate placement over this routed design.
