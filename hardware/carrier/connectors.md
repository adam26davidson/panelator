# Carrier connector selection and footprints

Updated 2026-09-30. Design selections for placement; **not a procurement or manufacturing
release**. Project-local footprints are assigned to J1–J4 in the schematic.
The electrical topology is now A2; see [electrical review](electrical-review.md). Hong Cheng sockets are now selected with
Economic/Standard eligibility recorded from the user-supplied JLC listing.
All four connectors must be assembled (see [manufacturing](manufacturing.md)). Physical mating and cable fit
remain prototype acceptance checks.

| Ref | Qty | Design selection | Mounting | Assembly / sourcing status |
|---|---:|---|---|---|
| J1, J2 | 2 | Hong Cheng **HC-PM254-8.5H-1x21PZ**, **C41376160** | Through-hole, 1 × 21, 2.54 mm | User supplied JLC listing: Economic and Standard, Wave Soldering, MSL 1; drawing checked; stock/quote and physical engagement remain open |
| J3 | 1 | BOOMELE **2.54-2*8P**, **C3406** | Through-hole, keyed male 2 × 8, 2.54 mm | Replacement selected 2026-09-30; Economic/Standard listed; confirm 220°C/10 s process and live stock |
| J4 | 1 | Bossie **BX-VH3.96-4PLT**, **C18077853** | SMT, vertical male 1 × 4, retention tabs | Economic/Standard eligible; drawing archived; polarity re-derived from photos 2026-09-30 (see below) but the original preview missed a mounting error; verify corrected placement |

All connector bodies go on the top. Through-hole solder joints project below the
PCB; allow underside clearance and have the PCBA service install them. This
preserves the no-user-soldering requirement. Do not silently mark sockets DNP
or substitute a hand-trimmed strip if procurement fails.

## SMT alternative search — user preference update

The SMT search below preceded the user finding the Economic-compatible Hong Cheng
through-hole sockets, which now replace Samtec at J1/J2. J3 still uses the
On Shore footprint; the SMT HUB alternative remains available for evaluation.
This is a mixed SMT/through-hole design, not an all-SMT release. SMT package type
alone does not establish Economic support.

| Function | SMT candidate | Evidence / unresolved items |
|---|---|---|
| HUB75 | **XYECONN IDC2.54-US2S-8A / C22387748** | JLC explicitly lists SMT Assembly, Economic and Standard; requires an assembly support fixture. Manufacturer drawing checked; replacement footprint not yet created. |
| Dev-board sockets | **Samtec SSW-121-22-L-S-VS-K-TR**, two required | Valid configuration from Samtec SMT catalogue: 21 contacts, single row, vertical SMT, pick/place film and tape/reel. Exact JLC sourcing and Economic eligibility remain unverified. |
| Power | **Bossie BX-VH3.96-4PLT / C18077853** | Already SMT; retain pending existing fit/polarity checks. |

HUB source: [JLC listing](https://jlcpcb.com/partdetail/XYECONN-IDC2_54_US2S8A/C22387748)
and archived manufacturer drawing (`XYECONN-C22387748.pdf`, external), rev A.
The -8A row is eight positions per row (16 contacts), 2.54 mm pitch, 17.78 mm
end-contact span, 27.92 mm body length, and 4.50 mm key opening. Recommended lands
are 1.02 × 4.60 mm, with 11.50 mm overall span across both land rows
(6.90 mm between land-row centres). This is a different footprint from 302-S161.
The drawing does not number contacts, so document project pin 1/key orientation
explicitly before replacement. It lists PA6T, 240°C for 30–60 seconds or 260°C for
10 seconds; assembler profile and fixture cost must be confirmed in the quote.
No stock quantity/price is frozen from cached web results.

Socket source: [Samtec SMT catalogue](https://suddendocs.samtec.com/catalog_english/ssw_sm.pdf),
archived copy (`Samtec-SSW-SMT-catalog.pdf`, external). The catalogue supports the
21-position configuration and -K/-TR options, .025-inch square mating posts,
and insertion depth 3.68–6.35 mm. This is a manufacturer-defined candidate, not
proof of immediate stock or JLC Economic eligibility. Do not replace it with an
unverified 20-pin socket, or split a row into shorter housings without checking
end-wall interference and placement tolerances. Carrier support should keep
insertion/removal forces from peeling SMT pads; include mating-force and support
review with the final socket choice.

**Current status:** the Hong Cheng through-hole sockets resolve the previously
unverified socket assembly eligibility. The Samtec SMT part remains an unselected
alternative. The SMT HUB footprint has not yet been implemented.

## Dev-board sockets — Hong Cheng selected

Source: user-supplied C41376160 manufacturer drawing (`C41376160.pdf`, external),
rev A, explicitly titled **HC-PM254-8.5H-1x21PZ**. The user's JLC listing specifies
Economic and Standard, Wave Soldering and MSL 1; this is recorded user-provided
evidence, not a live stock check or purchased assembly quote.

- 21 positions, 2.54 mm pitch; first-to-last centres **50.80 mm**.
- Recommended PCB hole diameter **1.02 mm**, layout tolerance ±0.05 mm.
  Local copper pads are 1.80 mm, a carrier design choice.
- Body length **53.74 ±0.30 mm**: the 21-position table gives B = 53.34,
  while the actual overall dimension is **B + 0.4**.
- Body width **2.40 ±0.15 mm**, height **8.50 ±0.15 mm**;
  solder tails **3.00 ±0.20 mm**, rectangular 0.64 × 0.40 mm.
- Local origin is pin 1; numbering increases along +Y toward the USB end.
  Both socket rows retain the accepted **25.40 mm** centre spacing.

Selected footprint:
`Carrier:HongCheng_HC-PM254-8.5H-1x21PZ_1x21_P2.54mm_Vertical`.
J1/J2 retain their existing electrical pin assignments. The socket is unkeyed;
mark the antenna/USB ends clearly during placement.

The drawing does **not** specify the acceptable mating-post dimensions or insertion
depth. Its 0.64 × 0.40 mm dimension describes the socket's solder tails, not proof
of mating compatibility with the dev board. Verify the board's actual male pins,
exposed length, engagement, underside component clearance and assembled height
with a sample. The approximate board dimensions remain 27.8 mm wide and 65 mm long;
outline offsets, mounting holes and antenna clearance still need measurement.

The drawing lists processing limits of 200°C for 30–60 seconds and 255°C for
5 seconds. Have the assembler apply the appropriate through-hole process; do not
infer full SMT reflow compatibility from PA6T material or Economic eligibility.
Allow underside clearance for the solder tails and joints.

The earlier Samtec drawings and unused footprint are retained as research history;
they are no longer assigned to the schematic or regenerated as active sockets.
The Hong Cheng drill and body dimensions are checked independently rather than
reusing the Samtec geometry unchanged.

## HUB75 header

**2026-09-30 update:** selected BOOMELE C3406 on the existing compatible land
pattern. See [replacement qualification](j3-replacement.md) for dimensional,
keying and process comparisons. The On Shore dimensions below document the
retained footprint origin; its purchasing selection is superseded.

Sources: [manufacturer product page](https://www.on-shore.com/part/302-s-interconnect-shrouded-box-header-straight/),
archived drawing (`OnShore-302-S.pdf`, external) (rev E), and
[JLC assembly listing](https://jlcpcb.com/partdetail/On_ShoreTech-302S161/C17665511).

Footprint: `Carrier:OnShore_302-S161_2x08_P2.54mm_Vertical`.
The drawing specifies 1.10 mm holes on a 2.54 × 2.54 mm grid. Local copper pads
are 1.80 mm. The 16-position body is 27.98 mm long, with 9.10 mm maximum width
and height; tails extend 3.00 mm below the seating plane. Reserve insertion and
cable-bend room beyond its component courtyard.

At footprint rotation zero, component side:

```text
           2  4  6  8 10 12 14 16    y = -2.54
pin 1 ->   1  3  5  7  9 11 13 15    y = 0
                  key opening        +Y / odd row
```

The 4.50 mm key opening is centred along the odd-pin wall, following the drawing.
Pin 1 is the footprint origin, square pad and external triangle. Electrical
mapping remains the checked HUB75 table in the hardware brief; pin 8 is address E,
not ground. Use a purchased, preassembled 16-conductor female-to-female IDC cable.
Confirm pin 1 → pin 1 through pin 16 → pin 16 and key orientation against the
actual panel input. The fit sheet is a top view, not a mirrored mating-face view.

## Bossie power header

Source: user-supplied BX-VH3.96-NPLT drawing (`C18077853.pdf`, external), rev A,
**4PLT row**. Footprint:
`Carrier:Bossie_BX-VH3.96-4PLT_1x04_P3.96mm_Vertical_SMD`.

The component-side land drawing yields these coordinates (mm):

| Pad | X | Y | Land size |
|---|---:|---:|---|
| 1 | 0 | 0 | 2.50 × 6.00 |
| 2 | 3.96 | 0 | 2.50 × 6.00 |
| 3 | 7.92 | 0 | 2.50 × 6.00 |
| 4 | 11.88 | 0 | 2.50 × 6.00 |
| Unnumbered anchor | -3.45 | 5.50 | 1.50 × 3.00 |
| Unnumbered anchor | 15.33 | 5.50 | 1.50 × 3.00 |

Anchor X derives from the 2.70 mm inner-edge offset plus half its 1.50 mm width.
Corrected 2026-10-04 after JLC reported missed mounting tabs; the original
footprint placed each anchor 1.50 mm too far inward. See [J4 correction](j4-correction.md).
Anchor Y is half the 6 mm contact land + 1 mm gap + half the 3 mm anchor land.
Both anchors have copper, mask and paste, but **no electrical net or pin number**.
No mounting drill holes are specified. The drawing gives no contact numbering;
1–4 left-to-right here is a project convention, not a claimed manufacturer pinout.

The nominal body is 19.80 × 9.30 × 11.60 mm. Precise body-to-land registration
is not fully dimensioned. The approximate body rectangle is on **Dwgs.User**;
it is not a verified fabrication outline or a 3D model. The oversized courtyard
reserves X = -4.75…16.75, Y = -4.00…10.50. Confirm body registration with a sample
or additional manufacturer dimensions before a tightly constrained placement.

J4.1/2 = HARNESS_5V and J4.3/4 = GND. The user accepted fit/polarity on
2026-09-24; no additional measurements were provided. Preserve this mapping.

**Polarity derivation (2026-09-30, from photos and the drawing):** the Bossie
section A-A and mated view put the lock barb on the wall the gull-wing leads exit
from, so the plug lever sits on the footprint's -Y (lead-pad) side, which is the
board's top edge at rotation 0. On the panel's JP1 photos the mated plug's lever is
on the side opposite JP1's leads and the red wires occupy the two VCC positions;
the spare plug is wired the same (mating-face view, lever on the left → red in the
top two holes). Rotating that plug so the lever points to the carrier's top edge
puts red on J4.1/2 = HARNESS_5V. Confirm with continuity, not photos alone. The older
11.3–11.5 mm rough measurement is not silently reconciled with the selected
11.88 mm contact span. A loose sample header permits a solder-free mating check.
Provide mechanical support near J4; also reserve finger/latch and cable clearance.

## Assembly and remaining release gates

[JLC capabilities](https://jlcpcb.com/capabilities/pcb-assembly-capabilities) allow
single-side SMT/through-hole placement in Economic assembly. Its
[assembly FAQ](https://jlcpcb.com/help/article/pcb-assembly-faqs) describes manual
assembly for parts labelled “Wave Soldering”; do not assume a particular physical
process from that library label. Confirm the complete BOM, finish/temperature
compatibility, lead protrusion and quoted assembly service before ordering.

- Recheck C41376160 stock and quoted installation of both sockets at order time.
- Test socket row spacing and exposed pin engagement with the actual board.
- Test power-plug mating, latch access and polarity; confirm Bossie body registration.
- Verify HUB75 cable continuity/keying and panel pin 1.
- Follow the A2 [electrical review](electrical-review.md) for prototype power-state, blanking and protection acceptance checks.

## Review and reproduction

Open the [1:1 fit-check PDF](kicad/carrier/review/connector-fit-check.pdf).
Print at **100% / Actual size**, disable fit-to-page, then measure both 50 mm
calibration bars. Align the dev-board pins with the two socket rows. This checks
planar spacing only; it cannot establish connector engagement or latch fit.

```sh
python3 hardware/carrier/tools/generate_connector_footprints.py
bash hardware/carrier/tools/review_schematic.sh --regenerate
python3 hardware/carrier/tools/check_connector_footprints.py
python3 hardware/carrier/tools/export_connector_fit_check.py
```

The first command regenerates the local footprints and library table. The second
explicitly replaces the schematic from its generator; omit `--regenerate` to
preserve GUI edits. The last two need KiCad's `pcbnew` Python module. The checker
loads the actual files through KiCad and checks pads, pitch, drills, anchor lands
and schematic assignments. The PDF exporter plots those same footprints via a
temporary unconnected board; it creates no carrier layout or fabrication files.

KiCad 10.0.6's Python import emits `PROPERTY_ENUM` assertions in this environment,
but footprint loading and export complete successfully. Checks do not establish
stock, physical mating, solder-process acceptance or electrical safety.
