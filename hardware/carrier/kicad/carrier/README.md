# Carrier schematic A2 — review draft

Overall progress and remaining ordering steps: [project status](../../manufacturing.md).

Open `carrier.kicad_pro` in KiCad 10.0.6. Readable export:
[schematic PDF](review/carrier.pdf). The [routed PCB review](../../routing.md) and
[draft manufacturing package](../../manufacturing.md) exist; no manufacturing release yet.
J3 selects C3406; see its [replacement review](../../j3-replacement.md).
A2 preserves the 14 firmware GPIO assignments and both 21-pin socket mappings.

The [electrical review](../../electrical-review.md) records the circuit rationale,
datasheet evidence, calculations, power-state matrix and prototype acceptance
checks. It supersedes A1's AHCT541, always-enabled buffers and unselected fuse.

## Current circuit

- U1/U2: **SN74LVC8T245PWR**, dual-supply translators, fixed A-to-B direction.
  A uses DEV_3V3; B uses +5V_BUF. Specified power-off isolation addresses the
  unpowered buffer outputs that A1 could not establish. Footprint is TSSOP-24.
- U5: **TLV810EA29DBZR** supervises DEV_3V3 and disables both translators during
  undervoltage/startup. R27 biases MCU_OE high during high-impedance reset;
  D1/R29 separately bias panel OE high when translator outputs float.
  R32 discharges DEV_3V3. U5 does not drive the dev-board EN pin.
- R1–R14: 33 Ω series starting values. R15–R26: non-strapping input pull-downs.
  GPIO45 has no added pull. R33 biases unused translator inputs; unused outputs
  are unconnected. C2/C3 and C5/C6 bypass both rails of the translators.
- Power: **J4 → F1 → U4 TPS2553 → +5V_BUF → U3 LM66100 → DEV_5V → J2.21**.
  F1 is a 1 A-hold PTC. U4's 27 kΩ setting gives a calculated static limit of
  0.878–1.047 A including 1% resistor tolerance. U3 retains CE tied to VOUT.
  R28/R31 expose diagnostic status nets only, with no MCU connection.

All parts have JLC numbers in the [BOM](../../bom.md). Selecting parts does not
establish measured current demand, fault coordination or manufacturing readiness.

## Operating rules

**User decisions, 2026-09-21:** simultaneous external power/USB is out of scope;
connect both harness plugs and the ribbon before switching on, and switch off
before changing any connection. No additional panel-power sense cable is planned.

For USB programming: panel supply off, carrier J4 unplugged, one USB port only.
Disconnect USB before reconnecting J4/restoring external power. PCB
legends: **DISCONNECT J4 BEFORE USB** and **POWER OFF BEFORE CHANGING CABLES**.
Unknown clone USB isolation no longer blocks this workflow. Accidental
simultaneous connection is not protected. U3 prevents the normal USB-fed DEV_5V
power path from energizing the buffers, but is not USB-host isolation.

## Remaining gates

- Physical fit/polarity step accepted by the user on 2026-09-24. J4 pins 1/2
  are +5 V and 3/4 are ground in the routed design. No additional measurement
  values were supplied; the partial 3D model still cannot establish enclosure height.
- Verify the provisional 0.5 A continuous / sub-0.8 A burst / ≤60°C local-ambient
  envelope, regulator headroom, inrush and fault transients on real hardware.
- Check actual panel OE loading/default-high voltage, reset, absent-controller,
  common supply ramps and brownout recovery. Panel-off/carrier-on is not detected
  by this architecture; its residual fault risk is documented in the review.
- GPIO48 also drives the onboard RGB LED; confirm signal loading. Validate the
  33 Ω series values with the final ribbon. No firmware remapping is assumed.
- Recheck stock, Economic assembly eligibility, footprint package drawings and
  BOM/placement orientation at ordering. See [connectors](../../connectors.md).

## Reproduce and verify

Refresh exports from the current native schematic, preserving GUI edits:

```sh
bash hardware/carrier/tools/review_schematic.sh
```

Explicitly rebuild the native schematic and local symbols first:

```sh
bash hardware/carrier/tools/review_schematic.sh --regenerate
```

The generator creates the project only if missing; KiCad owns its settings.
Exports under `review/` are derived and must be refreshed after GUI edits. A failed
run may leave partial exports. The workflow checks ERC, all signal paths, power
separation, protection/supervisor connections, part values and review BOM coverage.
No rule suppression is used to achieve zero ERC violations. These checks do not
prove analog behavior or hardware fit.
