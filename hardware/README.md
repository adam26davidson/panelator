# panelator hardware: the carrier board

## What this is

Carrier **A2** connects the 42-pin ESP32-S3-N16R8 devkit to one 128×64 HUB75E
LED panel over a short keyed 16-way ribbon. The panel and carrier use separate
branches of a common 5 V harness. Panel load does not pass through the carrier.
See the [brief and hardware photos](carrier/README.md).

## Status

Routed prototype, **not released for manufacture**. The [manufacturing review](carrier/manufacturing.md)
identifies the corrected J4 package, what to check in the assembler's final
placement and which measurements still need a prototype. Clean KiCad reports
are not evidence of physical fit, harness polarity or electrical performance.

**A2 does not support simultaneous USB and external power.** Switch off the
panel supply before handling cables. For programming unplug J4, use one USB
port only, then disconnect USB before restoring J4. For normal use connect
both power branches and the ribbon before turning on. Do not hot-plug.

## Pin mapping

The firmware keeps the existing `devkit_carrier_a1` ID: A2 shares its pin map.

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

HUB75 pins 4 and 16 are ground. Viewed from above with antenna up, J1 is
left and J2 right, pin 1 at the top. J1.1 and J2.1 are ground, J1.2 and J1.21
are DEV_3V3 and J2.21 is DEV_5V. See the [complete header table](carrier/README.md#dev-board-header-layout).
GPIO45 is a strap with no added pull. GPIO48 also drives the onboard RGB LED.

## Design notes

U1/U2 are SN74LVC8T245PWR translators with 33 Ω output resistors. U5 monitors
DEV_3V3 and disables translation during startup; D1/R29 bias panel OE high while
+5V_BUF is present. The shared firmware profile waits 500 ms before panel init.
This does not guarantee blanking on every reset or recovery after a brownout.

J4 feeds a 1 A hold PTC, TPS2553 current limiter and the translator B supply.
An LM66100 feeds DEV_5V; it does not isolate a host from the devkit's USB rail.
J3 is the keyed BOOMELE C3406 on the retained OnShore land pattern. Read the
[electrical limits](carrier/electrical-review.md) and [connector evidence](carrier/connectors.md).

## Files

- [KiCad 10 project](carrier/kicad/carrier/README.md), [schematic PDF](carrier/kicad/carrier/review/carrier.pdf),
  [routed board](carrier/kicad/carrier/carrier.kicad_pcb), [local footprints](carrier/kicad/carrier/Carrier.pretty/).
- [Placement](carrier/placement.md), [routing](carrier/routing.md), [3D limitations](carrier/3d-models.md),
  [parts](carrier/bom.md), [manufacturing draft](carrier/kicad/carrier/manufacturing/).
- [Review tools](carrier/tools/). From the repository root with KiCad 10 CLI,
  libraries and its Python `pcbnew` bindings installed, run
  `python3 hardware/carrier/tools/verify_a2.py` to rebuild in a temporary copy.
  Do not regenerate placement over the routed board.

## Provenance

The A1 snapshot from `char-matrix-dashboard` commit
`6b71a6e7652a0f6b9d462b4cb646abe227ecdd1c` arrived via
`a52a4008dc29f180360e3469112c4bf258a08005` and was moved here in `67ed3a2`.
The maintainer removed photo EXIF data and made the XML source path relative.

A2 was recovered from the predecessor's **uncommitted working tree**, not
that commit. The native design and October 4 quotation files are preserved at
[their original hashes](carrier/kicad/carrier/manufacturing/manifest.json).
Review tools and documentation were adapted for this repository and the XML
source path made relative. The original sanitized photos remain. Private
ordering records, third-party datasheets, seller pinout images and the derived
STEP assembly are not distributed here. Obtain drawings by the part numbers in
[the BOM](carrier/bom.md); see the brief for the seller pinout link.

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
licence. The A2 supervisor symbol derives from KiCad's `TCM810` library symbol.
