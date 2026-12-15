# A2 electrical review — 2026-09-21

Status: schematic changes implemented; [routed PCB review](routing.md) now exists,
not a manufacturing release. Firmware GPIO assignments and socket mapping are
unchanged. Circuit checks are not substitutes for prototype measurements.

**Prototype decision, 2026-09-24:** the user has no measurements or measurement
equipment available and explicitly authorized proceeding without them. The
pre-order measurement gates below are deferred for this prototype, not passed.
Retain all unverified targets and acceptance checks for assembled-board testing;
see [manufacturing preparation](manufacturing.md).

## Operating contract

The user accepted the following on 2026-09-21: connect both harness power plugs
and the HUB75 ribbon before switching on; switch the supply off before changing
any connection. Do not hot-plug the dev board. A ribbon carries no panel-power
sense signal, so the carrier cannot detect an independently disconnected panel.

USB programming: panel supply off, carrier J4 unplugged, one USB port connected.
Disconnect USB before reconnecting J4 and restoring external power. Simultaneous
USB/external power and simultaneous use of both USB ports are unsupported.
The carrier does not establish the clone's internal USB-host isolation.

## Signal and blanking changes

U1/U2 change from SN74AHCT541PWR to **SN74LVC8T245PWR / C27643**, TSSOP-24.
These are different devices and footprints, not drop-in substitutions. A-side
power and DIR use DEV_3V3; B-side power uses +5V_BUF. Direction is permanently
A to B. Inputs A1–A8 are pins 3–10, corresponding outputs B1–B8 pins 21–14;
/OE is 22; VCCA is 1; VCCB is 23/24; grounds are 11/12/13.

[TI datasheet](https://www.ti.com/lit/ds/symlink/sn74lvc8t245.pdf), sections
5.6 and 7.3–7.4, specifies partial-power-down I/O leakage and supply isolation.
Unlike the A1 buffer selection, this addresses externally driven outputs with
the device off as well as powered MCU inputs. C2/C3 bypass the B rails; C5/C6
bypass the A rails. R33 biases the two unused A inputs low; unused B outputs
are unconnected. No pull resistor is added to GPIO45.

U5 **TLV810EA29DBZR / C2864432** monitors DEV_3V3 and drives both buffer /OE
pins directly. Its active-high RESET becomes BUFFERS_DISABLED, not the ESP32
reset signal. R27 still pulls MCU_OE high for GPIO10 high-impedance reset.
R32 = 10 kΩ discharges DEV_3V3 with the controller absent. C7 bypasses U5.

[Supervisor datasheet](https://www.ti.com/lit/ds/symlink/tlv803e.pdf), sections
7.5–7.6: 2.93 V nominal falling threshold, ±2%; 0.9–1.5% hysteresis;
130–270 ms release delay (200 ms typical). Falling-supply propagation is finite
(50 µs maximum under the stated test conditions). The active-high TLV810E's
specified POR bound is **0.9 V**, despite the family headline's 0.7 V claim.
Do not extrapolate normal logic operation into the translator's sub-1.65 V
supply region or promise glitch-free behavior for arbitrary supply waveforms.

D1 **1N4148W / C81598** and R29 = 10 kΩ provide a separate default-high bias
for PANEL_OE while the translators are disabled or the controller is absent:

`+5V_BUF -> D1 anode (2) -> D1 cathode (1) -> R29 -> PANEL_OE`

This bias has no direct connection to an ESP32 pin. D1 prevents a panel-side
OE pull-up from feeding the dead +5V_BUF rail through R29 (apart from leakage).
The Semtech drawing (`Semtech-1N4148W.pdf`, external) confirms the diode pinout.
At 25°C it specifies 0.715 V maximum forward drop at 1 mA. Bias current with OE
low is below 0.56 mA for a 5.5 V source and 1% resistor tolerance. Check the
actual panel's high threshold, pull-down loading and diode temperature behavior:
there is no verified panel input schematic. R29 cannot blank a powered panel
when the carrier's own 5 V is absent.

Panelator waits 500 ms before display initialization
(`firmware/main/main.c`, app_main), longer than U5's 270 ms maximum release delay
for normal startup. Retain this margin. After a brownout, a supervisor does not
replay panel initialization; verify that the controller/panel recover together.
GPIO48 remains shared with the dev board's RGB LED; check for loading/flicker.

## Power protection and design envelope

`J4 -> F1 -> FUSED_5V -> U4 -> +5V_BUF -> U3 -> DEV_5V`

The panel's high-current feed does not pass through this circuit. C8 bypasses
U4's input; C1 is on its output; U3 retains C4 and CE-to-VOUT feedback.

F1 is now selected for the review design: **LUTE 1206L100/30NR / C7542958**.
The archived manufacturer sheet (`LUTE-1206L.pdf`, external), revision 2020,
includes this exact suffix. Its recommended lands are 1.0 × 1.8 mm, with a
1.8 mm inner gap (2.8 mm centers), implemented as a local footprint. Body
maximum is 3.6 × 1.9 × 1.4 mm. Hold is 1 A at 25°C, 0.69 A at 60°C and
0.48 A at 85°C. Trip is 1.8 A at 25°C; the 0.3 s maximum trip figure applies
to an **8 A test**, not every overload. Rating is 30 V / 40 A fault current;
Rmin = 0.05 Ω and R1max = 0.30 Ω after the specified conditioning.

U4 **TPS2553DBVR / C55266**, SOT-23-6, adds controlled current limiting ahead
of U3. IN=1, GND=2, EN=3 tied to IN, /FAULT=4, ILIM=5, OUT=6.
R30 = **27 kΩ, 1% / C22967** sets the limit. R31 pulls /FAULT to FUSED_5V;
it is diagnostic only and does not connect to an MCU input. This is the
constant-current TPS2553, not its latch-off '-1' variant.

[TI TPS2553 datasheet](https://www.ti.com/lit/ds/symlink/tps2553.pdf), section
9.5, gives (R in kΩ, resulting current in mA):

- Minimum: `25230 / (27 * 1.01)^1.016 = 877.5 mA`.
- Nominal: `23950 / 27^0.977 = 956.9 mA`.
- Maximum: `22980 / (27 * 0.99)^0.94 = 1047.1 mA`.

This static limit is below U3's 1.5 A continuous rating. It is **not** an
instantaneous peak-current guarantee: U4 response delay, C1 discharge into U3,
short-circuit overshoot, thermal shutdown and wiring inductance still matter.
F1 supplies backup overload protection, not precision semiconductor protection.
No claim is made that every single-component failure is contained.

Provisional design targets, not measurements of this clone: **0.5 A continuous
carrier input, bursts below 0.8 A, local ambient at most 60°C**. This leaves
PTC derating and static current-limit margin; verify Wi-Fi/LED/translator load
and inrush against these targets before ordering. A 5 V / 15 A PSU label does
not bound its capacitor-discharge fault peak or establish F1 coordination.

At 0.5 A, F1's 0.30 Ω conditioned resistance alone gives 0.15 V drop and
75 mW. Add U4/U3 on-resistance, traces, harness drop and the clone regulator's
dropout. For orientation only, using 85 mΩ typical U4 and 79 mΩ typical U3 adds
about 82 mV at 0.5 A. This mixed bound/typical estimate is **not a worst-case
headroom calculation**. Confirm DEV_5V/DEV_3V3 at load, particularly with a low
PSU setting. Neither the PTC nor U4/U3 provides supply regulation or a verified
overvoltage/reverse-polarity protection system.

U3 retains the A1 reverse-blocking hookup for USB-only programming. Its finite
reverse transient response and startup hysteresis remain prototype checks;
USB-host source arbitration is no longer a requirement.

## State review and remaining acceptance checks

| State | A2 response / limitation |
|---|---|
| Normal external supply, all cables connected, no USB | U4 limits overloads; U5 releases translation after valid DEV_3V3; firmware drives panel. |
| USB only; J4 unplugged; panel supply off | U3 blocks the power path toward buffers; translator power-off isolation prevents normal signal drive to the panel. Check residual rail voltages/leakage. |
| Controller absent, carrier and panel powered | A rail discharges; translators isolate; D1/R29 bias panel OE high. Check panel input loading. |
| Controller reset, supplies valid | R27 drives MCU_OE high when GPIO10 is high impedance. U5 is a rail supervisor, not a detector of every software/reset event. |
| DEV_3V3 undervoltage | U5 disables translation after its detection delay; D1/R29 blank the panel while +5V_BUF remains valid. Verify ramps and recovery. |
| Carrier power lost, panel remains powered | Ioff-rated translator outputs and D1 address backfeed paths; panel blanking is not guaranteed with no bias source. Check actual panel pulls and residual charge. |
| Panel power lost, carrier remains powered | Carrier cannot detect this. Its outputs can back-power panel inputs. User accepted power-off-before-reconnection; a broken panel power wire remains an unprotected fault. |
| Common supply ramps/brownouts | Logic supply limits, panel internal sequencing and stored charge prevent a universal no-flash guarantee. Test slow/fast startup, shutdown and dips. |

Fit/polarity step accepted by the user on 2026-09-24. Before manufacture:
measure load/headroom/temperature, verify low-current power-state behavior and startup blanking,
and validate output edges with the actual short ribbon. Short-circuit testing
should use a controlled/current-limited source and suitable instruments, not an
uncontrolled short across the 15 A harness. Routing is complete; these electrical validation gates remain explicit.
