# Carrier mechanical interface — updated 2026-09-24

The user will design a printed back assembly around the carrier and panel. The
carrier therefore provides its own mounting pattern, independent of the panel's
existing holes. This supersedes waiting for a panel-specific carrier mounting area.

Native board: [carrier.kicad_pcb](kicad/carrier/carrier.kicad_pcb).
[Preview](kicad/carrier/review/placement-preview.svg) and
[1:1 fit sheet](kicad/carrier/review/placement-fit-check.pdf).
A [partial 3D view and STEP export](3d-models.md) are available; generic
connector models and missing parts are explicitly listed there.
**Routed design review; not a manufacturing release.** See [routing.md](routing.md). All 52 A2 components are present
with schematic UUID links, purchasing fields and assigned pad nets. Four mounting
holes and five bare probe pads are board-only features, excluded from assembly BOM/positions.

## Bracket interface

| Feature | Draft dimension |
|---|---|
| Overall board envelope | 90 × 70 mm |
| Board construction | Two copper layers, nominal 1.6 mm thickness |
| Mounts | Four 3.2 mm non-plated through holes for M3 screws |
| Mounting grid | 80 × 45 mm |
| Hole centers from top-left, component-side view | H1 (5,20), H2 (85,20), H3 (5,65), H4 (85,65) mm |
| Screw/support reservation | 8 × 8 mm square centered on each hole |
| Antenna-end opening | 36 mm wide × 13 mm deep; left edge 10 mm from board left |
| Dev-board sockets | 25.40 mm row centers; 21 positions at 2.54 mm pitch |
| Socket pin 1 locations from board top-left | J1 (15,15), J2 (40.4,15) mm |

Board top-left in the native file is (100,100) mm. Bracket dimensions above use
local coordinates, so CAD imports can translate the origin without changing fit.
The top mounting row is 20 mm below the top edge; it is not a symmetric corner
pattern. This leaves room for the antenna opening and the upper connectors.

Reserve space below the PCB for through-hole tails and solder joints; printed
supports must contact the mounting areas rather than traces or component leads.
Use screw heads/supports that fit within the reservation, and choose screw lengths
from the actual bracket stack. Final standoff and enclosure heights remain open:
socket engagement, the dev-board underside and inserted cable plugs have not been
measured in an assembled stack. Keep BOOT/reset accessible and allow the dev board
to be lifted straight out. No printed bracket model is generated in this step.

## Placement rationale and remaining fit assumptions

The dev board sits on the left, antenna up and USB ports at the lower edge.
Power and HUB75 headers are at the upper right. Both are vertical mating parts:
allow clearance above them for insertion, fingers/latches and cable bends.
Buffer ICs sit beside the socket rows; their series resistors face the HUB75
routing area. Protection parts sit below the power header, and decouplers are
placed close to their respective ICs. Routing may require local adjustments.
All populated components are on the top, with no small parts under the dev board.

The dev-board outline is **approximate**, 27.8 × 65 mm. For this draft only, its
top is assumed 10 mm above header pin 1 and its left edge 1.2 mm left of J1's pin
centers. This puts the USB end at the carrier's lower edge. These offsets were
not supplied by the user and are not measured facts. The printable outline,
antenna opening and USB access must be checked against the actual board.

The opening removes carrier material beneath the estimated antenna end. A native
rule area prohibits copper/components within the opening. This does not establish
the module's exact antenna keepout or RF performance: verify its true antenna
position and keep the printed assembly's metal fasteners and panel metal clear.
The two internal cutout corners now have 1 mm radii; confirm fabricator tooling
in the manufacturing review. The Bossie connector's body registration is also approximate;
its existing conservative courtyard is preserved.

Mounting rule areas exclude tracks, vias and copper fills. Pads and footprints
are allowed by those native areas so the mounting hole itself is legal; the
placement checker separately rejects electrical component geometry within each
full 8 mm reservation. Standard mounting-hole courtyards also participate in DRC.

## Checks and next actions

The user accepted the fit/polarity step on 2026-09-24; no additional measured
values were supplied. The original dimensional evidence and approximations above
remain recorded for the printed back assembly.

The updated mechanical checker verifies schematic components and pad nets,
top-side placement, socket spacing, mounting clearances and the five probe pads.
Full KiCad DRC reports **zero violations, zero schematic parity issues and zero
unconnected items** after filling ground copper on both layers.

The fit PDF remains printable at **100% / Actual size**, with fit-to-page disabled;
check both 50 mm calibration bars. See [routing.md](routing.md) for the completed
layout and remaining electrical/manufacturing work. The partial STEP file does
not establish plug clearance or assembled height.

## Reproduction

```sh
# Refill/check/export the current native board, preserving routing:
bash hardware/carrier/tools/review_placement.sh
```

Do not run `generate_placement.py --replace` on this routed board: it recreates
the historical unrouted placement and discards the routing, ground fills, probe
pads and later mechanical details. No manufacturing outputs or purchase are
produced by the review workflow.
