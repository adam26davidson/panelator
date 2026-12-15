# Carrier BOM sourcing — A2 review draft

Updated 2026-09-30. All components, including F1, now have selected JLCPCB part
numbers. This is not a manufacturing release or live assembly quote. Stock,
Basic/Extended classification and Economic eligibility must be rechecked when
ordering. New part listings report SMT Assembly and Economic and Standard.

## Non-connector parts

| References | Qty | Manufacturer / MPN | JLCPCB | Class | Value |
|---|---:|---|---|---|---|
| U1, U2 | 2 | Texas Instruments SN74LVC8T245PWR | [C27643](https://jlcpcb.com/partdetail/SN74LVC8T245PWR/C27643) | Extended | SN74LVC8T245PWR |
| U3 | 1 | Texas Instruments LM66100DCKR | [C2869734](https://jlcpcb.com/partdetail/LM66100DCKR/C2869734) | Extended | LM66100DCKR |
| R1, R2, R3, R4, R5, R6, R7, R8, R9, R10, R11, R12, R13, R14 | 14 | UNI-ROYAL 0603WAF330JT5E | [C23140](https://jlcpcb.com/partdetail/0603WAF330JT5E/C23140) | Basic | 33R |
| R15, R16, R17, R18, R19, R20, R21, R22, R23, R24, R25, R26, R27, R29, R33, R32 | 16 | UNI-ROYAL 0603WAF1002T5E | [C25804](https://jlcpcb.com/partdetail/0603WAF1002T5E/C25804) | Basic | 10k |
| R28, R31 | 2 | UNI-ROYAL 0603WAF1003T5E | [C25803](https://jlcpcb.com/partdetail/0603WAF1003T5E/C25803) | Basic | 100k |
| C1 | 1 | Samsung Electro-Mechanics CL21A106KAYNNNE | [C15850](https://jlcpcb.com/partdetail/CL21A106KAYNNNE/C15850) | Basic | 10u / 25V |
| C2, C3, C5, C6, C7, C8 | 6 | YAGEO CC0603KRX7R9BB104 | [C14663](https://jlcpcb.com/partdetail/CC0603KRX7R9BB104/C14663) | Basic | 100n / 50V |
| C4 | 1 | Samsung Electro-Mechanics CL10A105KB8NNNC | [C15849](https://jlcpcb.com/partdetail/CL10A105KB8NNNC/C15849) | Basic | 1u / 50V |
| F1 | 1 | LUTE 1206L100/30NR | [C7542958](https://jlcpcb.com/partdetail/1206L100/30NR/C7542958) | Extended | 1A hold PTC |
| U4 | 1 | Texas Instruments TPS2553DBVR | [C55266](https://jlcpcb.com/partdetail/TPS2553DBVR/C55266) | Extended | TPS2553DBVR |
| U5 | 1 | Texas Instruments TLV810EA29DBZR | [C2864432](https://jlcpcb.com/partdetail/TLV810EA29DBZR/C2864432) | Extended | TLV810EA29DBZR |
| R30 | 1 | UNI-ROYAL 0603WAF2702T5E | [C22967](https://jlcpcb.com/partdetail/0603WAF2702T5E/C22967) | Basic | 27k |
| D1 | 1 | ST(Semtech) 1N4148W | [C81598](https://jlcpcb.com/partdetail/1N4148W/C81598) | Basic | 1N4148W |

A2 replaces AHCT541 with dual-supply LVC8T245 in **TSSOP-24**, adds the TPS2553
current limiter, TLV810E supervisor and diode-isolated panel-OE bias. Do not
substitute pin-compatible-looking parts without checking power-off behavior,
thresholds, pinouts and package dimensions.

F1 is LUTE, not Littelfuse. Its local footprint follows the exact manufacturer
recommended pads. The 1 A PTC is backup protection; it does not enforce U3's
current rating by itself. See [electrical review](electrical-review.md) for
current-limit calculations, fuse derating and the unmeasured load envelope.

Capacitor effective values under DC bias and temperature remain a layout/power
validation check. Place bypass capacitors close to the associated supply pins.

J3 changed to C3406 after the original header was unavailable. See the
[J3 compatibility review](j3-replacement.md); soldering must respect 220°C/10 s.

## Connectors and totals

| References | Qty | Selection | JLCPCB |
|---|---:|---|---|
| J1, J2 | 2 | Hong Cheng HC-PM254-8.5H-1x21PZ | C41376160 |
| J3 | 1 | BOOMELE 2.54-2*8P | C3406 |
| J4 | 1 | Bossie BX-VH3.96-4PLT | C18077853 |

See [connector evidence and fit gates](connectors.md). Their recorded Economic
support includes through-hole assembly for the sockets and HUB75 header.
The unselected SMT HUB75 alternative is not included in the active BOM.

Current schematic: **52 components**, 17 review CSV lines. The dev board, panel, power supply and cables are existing
external assemblies, not carrier assembly BOM items. Assembly fees, attrition,
fixtures, inventory and lead time require the eventual JLC quote.

## Source of truth and regeneration

[parts.json](parts.json) supplies non-connector sourcing fields to the schematic
generator. Connector fields remain in that generator. The
[review CSV](kicad/carrier/review/bom-review.csv) is generated from the exported
native schematic netlist, so it also reflects GUI edits after review export.
Every current component has a selected part; the CSV remains a review artifact,
not a production upload file. Candidate columns are retained for future changes.

```sh
bash hardware/carrier/tools/review_schematic.sh
```

Use `--regenerate` only to explicitly rebuild the schematic from the generator.
The review export fails if a component has neither a selected part nor an
explicit candidate. Revisit quantities and selections after circuit changes.
