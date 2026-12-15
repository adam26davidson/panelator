# Carrier routing review — 2026-09-24

The A2 carrier is routed in the [native KiCad board](kicad/carrier/carrier.kicad_pcb).
[Top copper](kicad/carrier/review/routed-top.svg) ·
[Bottom copper, viewed from above](kicad/carrier/review/routed-bottom.svg) ·
[Fit sheet](kicad/carrier/review/placement-fit-check.pdf).
This is a design review, not a manufacturing release.

The user accepted step 1 (physical fit and power-polarity confirmation) and
authorized routing on 2026-09-24. No new measurement values were supplied.
The accepted 90 × 70 mm envelope, socket and connector locations, 25.4 mm socket
spacing and four-hole mounting pattern are preserved. The antenna cutout now has
1 mm radii at its two internal corners. F1 rotates 180° at the same center to
face its protected output toward U4; C7 moves beside U5 for shorter bypass wiring.
The printed back assembly still needs its actual component/plug height envelopes;
the partial STEP visualization is not a complete enclosure fit model.

## Copper and power

- Two copper layers, nominal 1.6 mm board. Plan for 35 µm (1 oz) finished copper;
  confirm the actual fabricator stack-up in the manufacturing review.
- 0.20 mm minimum track and copper clearance; 0.50 mm copper-to-edge clearance.
  Through vias use 0.60 mm diameter / 0.30 mm drill.
- Signals use 0.20 mm tracks. DEV_3V3 and buffer distribution branches use
  0.30 mm. Main power uses 0.60 mm, with local 0.35–0.50 mm escapes/branches.
  U4-to-U3 buffer-supply trunk is widened to 0.60 mm, with a 0.50 mm U3 escape.
  The fuse/limiter input bypass connections include 0.40 mm sections.
- Short local connections serve translator supply pins and bypass capacitors.
  Panel load current remains outside the carrier in the existing harness.
- Ground pours on both sides use 0.25 mm clearance, 0.20 mm minimum fill width,
  and remove isolated islands. Through-hole pads use 0.40 mm thermal spokes
  with 0.30 mm gaps; SMD ground pads connect directly. There are 27 added
  stitching vias in addition to the routed vias. Both mounting reservations and
  the antenna opening exclude copper.
- These are layout dimensions, not measured current/thermal or signal-integrity
  qualification. The 0.5 A continuous / sub-0.8 A burst envelope, regulator
  headroom, startup behavior and final ribbon still need the electrical checks
  recorded in [electrical-review.md](electrical-review.md).

The first pass used local Freerouting 2.4.1 from a KiCad DSN export, followed by
native-board trace-width correction, power-path widening, ground fills, stitching
and KiCad DRC review. Narrow 0.15 mm automatic escape segments were widened to
0.20 mm without relaxing the clearance rules. The final editable PCB is the
source of truth; replaying a router session or regenerating placement discards
later work. No cloud routing service was used.

## Probe pads and markings

Five bare 1.5 mm top-side probe pads are board-only features; they require no
assembled components and are excluded from the BOM and placement files.

| Pad | Net / printed label |
|---|---|
| TP1 | +5V_BUF / 5V BUF |
| TP2 | DEV_5V / DEV 5V |
| TP3 | DEV_3V3 / 3V3 |
| TP4 | GND |
| TP5 | PANEL_OE / OE |

Silkscreen identifies the board revision, panel output, J4 polarity and probe
pads, and retains the disconnect-J4-before-USB and power-off-before-cabling rules.

## Validation and remaining release work

KiCad reports **zero violations, zero unconnected items and zero schematic-parity
issues**. ERC also reports zero violations. Connectivity checks preserve all 14
firmware signal paths, power domains and A2 protection logic. The mechanical
checker verifies all 52 schematic components, their pad nets, top-side placement,
the five probe pads, socket geometry and four mounting reservations. Both copper
layers were visually reviewed. These checks do not replace prototype measurements.

Refresh from the native project after edits:

```sh
bash hardware/carrier/tools/review_schematic.sh
bash hardware/carrier/tools/review_placement.sh
python3 hardware/carrier/tools/check_connector_footprints.py
```

The PCB review script refills and saves zones, runs full DRC including exclusions,
and refreshes previews. It does not regenerate components or traces.

See the [corrected manufacturing package and release checks](manufacturing.md).
