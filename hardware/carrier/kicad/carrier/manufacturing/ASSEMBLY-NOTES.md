# Carrier A2 — quotation draft assembly notes

Updated 2026-10-04 for J4 pad correction. Not released for manufacture. Quote two fully assembled
boards from five fabricated boards, subject to current service minimums.

- Assemble all 52 BOM components on top, including J1/J2 sockets and J3 header.
  No user soldering; do not omit connectors or silently substitute parts.
- J3: BOOMELE 2.54-2*8P, **C3406**, replaces unavailable C17665511. The
  OnShore-named footprint is the retained qualified land pattern. This is a
  **16-pin** header despite the erroneous “2×5” suffix in the JLC listing title.
- **Confirm J3 solder processing respects 220°C maximum for 10 seconds.**
  Do not infer reflow compatibility from the library's assembly-service label.
  Respect the socket manufacturer's process limits as well.
- J3 key opening faces the odd-pin row; pin 1 goes to the square pad/triangle.
  Its tails may project up to 2.0 mm below nominal 1.6 mm PCB, plus solder.
- J4: Bossie BX-VH3.96-4PLT, **C18077853**. Corrected mounting-tab
  centers are 18.78 mm apart (previously 15.78 mm); each 1.50 × 3.00 mm
  anchor pad moved outward by 1.50 mm. Use the refreshed Gerbers.
- J4 pins 1/2 are +5 V, 3/4 ground. J4 CPL center is provisional; verify all
  four contacts and both anchor tabs against the library before approval.
- Reapply the September 30 JLC library rotation corrections after uploading:
  J1/J2 90°; U1/U2/U3 90° clockwise; U4/U5 180°. These are recorded
  preview adjustments, not replacement absolute CPL angles. Verify the overlay.
- Verify every IC pin 1 and D1 cathode against PCB pads. CPL angles use KiCad's
  convention; final assembler rotation corrections have not been approved.
- TP1–TP5 are bare probe pads; H1–H4 are nonplated mounting holes, not components.
- Preserve the antenna opening and 80 × 45 mm mounting grid. Review any added
  tooling-hole positions. Proposed fabrication: two layers, 90 × 70 mm, 1.6 mm,
  1 oz copper, green mask, white silkscreen, lead-free HASL.
- Retain manual placement confirmation; automatic confirmation must be disabled.

Stock, solder-process approval, final placement, full cost and purchase approval
remain open. Electrical measurements were deferred by the user for this prototype;
clean design-rule checks do not establish measured operation.

Upload `carrier-A2-gerbers.zip`, `carrier-A2-bom.csv` and
`carrier-A2-cpl-DRAFT.csv` for review. `native-positions-reference.csv` and
`placement-audit.csv` are reference files, not alternate upload files.
