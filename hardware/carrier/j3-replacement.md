# J3 replacement review — 2026-09-30

Selected replacement: **BOOMELE 2.54-2*8P, C3406**. Electrically and geometrically
compatible with the existing J3 land pattern. Manufacturing release remains
conditional on a compatible soldering process and assembler placement review.

Evidence: archived manufacturer drawing (`BOOMELE-C3406.pdf`, external), obtained
from [LCSC C3406](https://www.lcsc.com/datasheet/C3406.pdf), and
[JLC listing](https://jlcpcb.com/partdetail/BOOMELE_Boom_Precision_Elec-2_54_2_8P/C3406).
The JLC title contains an erroneous “2×5” suffix; select by **C3406**. The drawing
uses a generic n-position family; use n=8 (16 contacts), consistent with the part's
2×8 specification. The listing shows Economic and Standard, Wave Soldering.
Last authenticated inventory observation on September 24 showed 63,782 public
and 5,545 idle parts; this is not a September 30 stock reservation.

| Feature | C3406 drawing / comparison |
|---|---|
| Pins | 2 × 8, 2.54 mm pitch and row spacing, 17.78 mm end-pin span: exact match. |
| Pin section | 0.64 mm square. Even using +0.05 mm general tolerance, diagonal is 0.976 mm, below the existing 1.10 mm nominal finished hole. Drawing recommends 1.0 mm holes; retained 1.10 mm holes provide extra clearance. Fabricator hole tolerance still applies. |
| Body length | 8×2.54+7.6 = 27.92 ±0.50 mm; maximum 28.42 mm fits existing 29.50 mm courtyard. |
| Width | 8.8 ±0.1 mm body; 9.0 ±0.1 mm overall with ribs. Maximum 9.10 mm fits the 10.65 mm courtyard width. |
| Height | 8.8 ±0.1 mm above seating plane, within previous 9.10 mm header envelope. |
| Key | 4.5 ±0.1 mm opening, on the same wall as the pin-1 triangle. Orient to board odd-pin row (+Y). |
| Mating cavity | 6.57 ±0.1 mm width and 8×2.54+5.3 = 25.62 ±0.3 mm length; consistent with the original 16-way IDC interface. Actual user's ribbon part number/sample is unavailable. |
| Solder tails | Drawing shows both 3.3 ±0.1 and 3.5 ±0.1 mm. Use 3.6 mm maximum conservatively: up to 2.0 mm projection below nominal 1.6 mm PCB, plus solder. Allow extra underside clearance. |
| Electrical | 1 A/contact; only logic and signal ground pass through J3. Panel power uses the separate harness. No pin-map or firmware changes. |
| Soldering | Maximum 220°C for 10 s. Requires assembler process confirmation; Economic eligibility alone does not prove temperature compliance. |

The existing `Carrier:OnShore_302-S161_2x08_P2.54mm_Vertical` footprint name is
retained as the qualified land-pattern identifier. Its nominal body illustration
comes from On Shore; C3406's maximum body remains inside its existing courtyard.
No pad, net, track, hole, key direction or placement changes are required. BOM
manufacturer/MPN/LCSC fields in the native schematic, board and generator now
select C3406. The checker independently verifies the actual routed J3 contact grid,
hole/pad sizes, sourcing fields and body envelope.

Before release: check all 16 contacts and the key in JLC's placement preview,
confirm a process respecting 220°C/10 s, and recheck available quantity. Treat the
sample cable fit and underside clearance as physical prototype acceptance items.
Do not substitute a 10-pin header or use a generic reflow profile for this part.
