# panelator hardware: the carrier board

## What this is

The carrier for the LED panel: schematic revision A1, a review draft. It takes
the ESP32-S3-N16R8 devkit (the 42-pin board the
[design brief](carrier/README.md#dev-board) describes, two rows of 21) in two
sockets and connects to one 128×64 HUB75E panel (P2.5, 1/32 scan, RGB) by a
16-way ribbon cable. Its files are in [`carrier/`](carrier/).

The [design brief](carrier/README.md) takes the panel's figures from a product
listing, to be treated as listing specifications and not as a mechanical
drawing.

## Status

A schematic review draft. Its [ERC report](carrier/kicad/carrier/review/erc.rpt)
of 2026-09-19 shows no errors and no warnings (it lists four ignored checks).
There is no PCB layout, there are no fabrication outputs and there is no
manufactured board in these files. No automated check establishes manufacturing
readiness.

The design gates still open:

- [Unresolved before layout sign-off](carrier/kicad/carrier/README.md#unresolved-before-layout-sign-off):
  simultaneous USB and external 5 V, which depends on the devkit's own USB
  isolation (not verified), with its table of operating cases; blanking during
  power ramps, reset and a missing controller; the choice of F1; the
  provisional pin assignment of J4; the exact socket and ribbon header parts and
  the assembly stock of U3 and the buffers; header orientation, row spacing,
  support and antenna clearance.
- [Additional electrical review gates](carrier/kicad/carrier/README.md#additional-electrical-review-gates):
  GPIO48 and the onboard RGB LED; U3 reverse transients; U3 takeover; blanking;
  powered panel with dead buffers; F1 coordination.
- [Next steps and completion gates](carrier/README.md#next-steps-and-completion-gates):
  finish hardware identification; choose carrier mounting and cable length;
  choose assembler and available parts; set up KiCad and create the schematic
  (with its review of pin mapping, supply paths, logic levels and startup
  behaviour); place and route; prepare a reviewable manufacturing package;
  prototype validation.

## Pin mapping

The firmware's board definition takes its HUB75 pins from this table.

| Signal | HUB75 pin | GPIO | Socket pin | Buffer |
|---|---|---|---|---|
| R1 | 1 | GPIO42 | J2.6 | U1 channel 1 |
| G1 | 2 | GPIO41 | J2.7 | U1 channel 2 |
| B1 | 3 | GPIO40 | J2.8 | U1 channel 3 |
| R2 | 5 | GPIO2 | J2.3 | U1 channel 4 |
| G2 | 6 | GPIO1 | J2.2 | U1 channel 5 |
| B2 | 7 | GPIO39 | J2.9 | U1 channel 6 |
| E | 8 | GPIO14 | J2.19 | U2 channel 3 |
| A | 9 | GPIO45 | J2.15 | U1 channel 7 |
| B | 10 | GPIO48 | J2.16 | U1 channel 8 |
| C | 11 | GPIO47 | J2.17 | U2 channel 1 |
| D | 12 | GPIO21 | J2.18 | U2 channel 2 |
| CLK | 13 | GPIO12 | J1.20 | U2 channel 4 |
| LAT | 14 | GPIO11 | J1.19 | U2 channel 5 |
| OE | 15 | GPIO10 | J1.18 | U2 channel 6 |

HUB75 pins 4 and 16 are ground.

J1 is the devkit's left row and J2 its right row, numbered as the brief's
[Dev-board header layout](carrier/README.md#dev-board-header-layout) table
numbers them: seen from the component side, antenna at the top, positions 1 to
21 from top to bottom. The
[connector research](carrier/design-preparation.md#draft-schematic-connectivity)
calls these design assignments, and the socket footprints are not yet assigned.

The devkit's other connections in the netlist:

- `DEV_5V` at J2.21.
- `DEV_3V3` at J1.2 and J1.21.
- Ground at J1.1 and J2.1.
- The remaining socket pins (J1.3 to J1.17; J2.4, J2.5, J2.10 to J2.14 and
  J2.20) are unconnected.

Two cautions for the board definition, as the brief records them:

- GPIO48 also drives the devkit's RGB LED (so the seller pinout marks it; the
  onboard LED's loading and behaviour are still to be reviewed).
- GPIO45 is a strapping pin, and has no bias resistor.

## Design notes

**Level shifters.** Two SN74AHCT541PWR unidirectional buffers, U1 and U2
(proposed parts), supplied from the buffered 5 V rail (`+5V_BUF`), take the
fourteen signals from 3.3 V to 5 V. Both output enables of each are tied low in
this draft; U2's unused inputs are tied low and its unused outputs are
unconnected. The 33 Ω series resistors R1 to R14, between the buffer outputs and
the header, are starting values; final values need actual cable and signal
testing. The 10 kΩ resistors R15 to R26 hold the buffer inputs low; there is
none on `A`, whose GPIO45 is a strapping pin. R27 (10 kΩ) pulls `OE` to the
devkit's 3.3 V so the panel stays blank when GPIO10 is high impedance and both
supplies are valid. It does not guarantee blanking during power ramps, or with
the devkit missing or unpowered. See the
[KiCad README](carrier/kicad/carrier/README.md).

**Protection.** The fuse F1 (part not chosen: "TBD carrier fuse") sits between
the harness 5 V of the power connector J4 and the buffer rail. The LM66100DCKR
U3, the "proposed" reverse-current blocker, sits between the buffer rail and the
devkit's 5 V pin (J2.21), with the 100 kΩ resistor R28 pulling its status pin up
to `DEV_5V`; the status net is diagnostic only and does not reach the MCU. The
[Carrier power circuit](carrier/kicad/carrier/README.md#carrier-power-circuit)
section means them for this: the buffers stay on the external 5 V, upstream of
U3, so that USB is not intended to energize the panel or the buffers through the
devkit's 5 V header. U3 is not a fuse, regulator, current limiter or
overvoltage protector, and is not galvanic isolation. USB-host isolation inside
the devkit is unverified; the required
[operating cases](carrier/kicad/carrier/README.md#unresolved-before-layout-sign-off)
are not yet validated. J4 is the BX-VH3.96-4PLT (C18077853), the selected design
candidate; its pins 1 and 2 as +5 V and 3 and 4 as ground are a provisional
assignment, pending cable continuity and latch checks.

**Keyed HUB75 header.** J3 has sixteen pins in two rows of eight and is a
top-side male output header for the ribbon cable, marked PANEL OUT in the
schematic. The shrouded candidate part that
[design-preparation.md](carrier/design-preparation.md#connector-candidates)
names is the On Shore 302-S161, a 16-position 2.54 mm through-hole box header.
No footprint is assigned. The brief still asks for the orientation, pin 1, key
and pitch to be checked, with pin-for-pin continuity of the cable, before an
exact part is selected, and for pin 1 to be clearly marked.

## Files

Each top-level entry of [`carrier/`](carrier/):

| Entry | What it is |
|---|---|
| [`README.md`](carrier/README.md) | The predecessor's design brief for the carrier |
| [`design-preparation.md`](carrier/design-preparation.md) | Connector research and schematic preparation |
| [`kicad/`](carrier/kicad/carrier/README.md) | The KiCad project in `kicad/carrier/`: schematic, local symbol library, its README, and the review exports (PDF, netlist, ERC report) in `review/` |
| [`notes/`](carrier/notes/2026-09-19-carrier-pcb-planning.md) | The carrier planning log |
| [`reference/`](carrier/reference/) | Photos of the devkit, the panel and the power connectors, and a ruler measurement |
| [`tools/`](carrier/tools/) | The schematic generator, the connectivity check and the script that refreshes the review exports |
| [`.gitignore`](carrier/.gitignore) | Ignores Python caches |

The project (`carrier/kicad/carrier/carrier.kicad_pro`) opens in KiCad 10.0.6.
There are no layout or fabrication files.

Three files of the predecessor are left out, being other parties' work without a
licence to pass them on under this directory's:

- `reference/C18077853.pdf`, the connector manufacturer's drawing: get it by the
  LCSC part number C18077853.
- `reference/dev-board-pinout.png` and `reference/dev-board-pinout.avif`, the
  devkit seller's pinout image: it is at
  <https://ae-pic-a1.aliexpress-media.com/kf/Se0bcbcfdc2db4b03b0596ef2ce6e7a1bx.jpg_960x960q75.jpg_.avif>,
  the address the design brief gives.

The moved files are unchanged, so some of what they say points into the
predecessor's tree:

- Links to the three left-out files do not resolve.
- The design brief's links to `../firmware/` and the planning log's link to
  `../hardware/` pointed into the predecessor's tree, whose firmware is not in
  this repository.
- The KiCad README's commands name `hardware/tools/`; the tools are now in
  `hardware/carrier/tools/`.
- `tools/check_connectivity.py` reads the predecessor's paths, including its
  firmware's `main.cpp`, so it does not run here, and
  `tools/review_schematic.sh`, which calls it, stops there before exporting the
  PDF.

## Provenance

These files come from `char-matrix-dashboard` at
`6b71a6e7652a0f6b9d462b4cb646abe227ecdd1c`, through commit
`a52a4008dc29f180360e3469112c4bf258a08005` of this repository. Before pushing
that commit the maintainer stripped the photos' EXIF data and made one absolute
path in `review/carrier.xml` relative. They were moved here, without further
change and without the three files named above, on 2026-12-04.

## Licence

```
Copyright Adam Davidson 2026.

This source describes Open Hardware and is licensed under the CERN-OHL-S v2.

You may redistribute and modify this source and make products using it
under the terms of the CERN-OHL-S v2 (https://ohwr.org/cern_ohl_s_v2.txt).

This source is distributed WITHOUT ANY EXPRESS OR IMPLIED WARRANTY,
INCLUDING OF MERCHANTABILITY, SATISFACTORY QUALITY AND FITNESS FOR A
PARTICULAR PURPOSE. Please see the CERN-OHL-S v2 for applicable conditions.

Source location: https://github.com/adam26davidson/panelator

As per CERN-OHL-S v2 section 4, should You produce hardware based on this
source, You must where practicable maintain the Source Location visible on
the external case of the panelator carrier board or other products you
make using this source.
```

SPDX identifier: `CERN-OHL-S-2.0`; the full text is in [LICENSE](LICENSE).

Everything under `hardware/` (the schematic tools included) is under this
licence.

The one symbol of `Carrier.kicad_sym` is derived from KiCad's `74LS541` library
symbol, which the KiCad libraries' licence allows inside a design under the
design's own terms.
