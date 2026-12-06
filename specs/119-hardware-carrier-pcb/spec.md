# 119. The carrier design lives in `hardware/` under CERN-OHL-S v2, with its README, pin mapping and both licences stated

Status: written 2026-12-03 by the spec stage for issue #427, after the
maintainer's answer to question #7076041741 (where the predecessor's files
are, and who freezes the predecessor and when). A spec derived from its
parent design needs no maintainer approval of its own (delivery-system design
section 11).
Class: product. Domain: backend *(agent's call: the work is files under
`hardware/`, two README files and one vitest test under `tools/`; no profile
is nearer)*.
Parent: docs/product-spec.md
Derives from: [product spec](../../docs/product-spec.md) section 2 (the
carrier is the custom PCB from `hardware/`; hardware licence CERN-OHL-S,
software Apache-2.0; board-specific pins behind one firmware board
definition) and section 14 (`hardware/` holds the carrier PCB, moved from
`char-matrix-dashboard`; the predecessor is frozen with a pointer here);
[design tree](../../docs/design-tree.md) R1.Q7 (v0 is scoped to the current
hardware), R4.Q12 (hardware moves here, predecessor repo frozen) and R7.Q6
(Apache-2.0 software, CERN-OHL-S hardware).

## 1. Goal

`hardware/` holds only `.gitkeep` today, the root README says the hardware
licence is "added when the hardware files move in", and the carrier's design
files are in the predecessor repository
`adam26davidson/char-matrix-dashboard`, which is private.

The maintainer supplied the files by hand (section 3, "The source"). What
the predecessor holds is a schematic review draft, revision A1, made in
KiCad 10.0.6: a schematic, a local symbol library, a netlist, a PDF and an
ERC report, a design brief, connector research, reference photos, three
small schematic tools and a planning log. It holds no PCB layout and no
fabrication outputs, so the layout and the fabrication outputs the issue
names cannot be moved; this spec moves what exists, and the new README says
plainly what does not.

After this spec those files are in `hardware/carrier/` as the predecessor
has them, `hardware/LICENSE` is the CERN-OHL-S v2 text, `hardware/README.md`
names the board, the devkit and the panel, gives the pin mapping the
firmware's board definition takes its pins from, and records what the draft
says about the level shifters, the protection and the keyed HUB75 header;
and the root README states both licences.

The freeze of the predecessor is the second half of the issue. The
maintainer does it by hand after this spec's change has merged and wants to
be asked then (AC-7). No stage of this issue's chain runs after its merge,
so the asking is a sibling child of the product spec, `predecessor-freeze`,
that starts when this issue is done.

## 2. Out of scope

- **The freeze of the predecessor, and the asking for it.** The sibling
  `predecessor-freeze` (`docs/product-spec.md`, `## Children`); see AC-7.
- **Firmware.** No file under `firmware/` changes. The board definition that
  holds these pins is `firmware-panel-driver`'s
  (`docs/designs/product-v0-build.md`); it reads the table of AC-5. The
  predecessor firmware's driver settings (`import/firmware/` on the source
  branch) are that child's to read; this spec copies no line of them to
  `main` and leaves the branch `hardware-import` in place for it.
- **Any change to the design, and its completion.** No edit inside a KiCad
  file, no new revision, no layout, no fabrication outputs, no closing of the
  open design gates the predecessor's brief lists. A fault noticed while
  reading the schematic is a finding, not a fix.
- **The licence notice on the board itself.** CERN-OHL-S v2 asks for the
  notice and the source location on the documentation and, where practicable,
  on the product. Putting them in the schematic's title block and on a
  silkscreen changes the design, so it belongs to the next revision; this
  spec puts them in `hardware/README.md` (AC-3).
- **The predecessor's software.** Its desktop app and UDP-receiver firmware
  are not moved (product spec section 3: "the UDP-receiver firmware is
  history").
- **EDA checks in CI** (ERC, a rendered schematic), a bill of materials with
  suppliers, and a second board. `hardware/` gets one subdirectory per board
  so that the open-source PCB of product spec section 2 can sit beside this
  one later.
- **Product spec section 2 and the design tree's opening facts**, which
  describe the carrier as existing hardware. They are the maintainer's
  record; this spec changes neither (the gap is recorded as a finding on
  issue #427).

## 3. Acceptance criteria

**The source** (maintainer answer, question #7076041741: "hardware-import
pushed; freeze after merge (option 2)"). The predecessor's files are on the
branch `hardware-import` of this repository, pushed by the maintainer:
commit `a52a4008dc29f180360e3469112c4bf258a08005`, one commit on top of
`main`, copied from `char-matrix-dashboard` at
`6b71a6e7652a0f6b9d462b4cb646abe227ecdd1c`. `import/hardware/` is the
predecessor's complete `hardware/` directory (the KiCad carrier project
under `kicad/carrier/`, its review exports under `kicad/carrier/review/`,
`README.md`, `design-preparation.md`, `reference/`, `tools/`);
`import/firmware/` holds `main.cpp`, `config.example.h`, `platformio.ini`
and `partitions_hub75.csv`; `import/notes/` holds the carrier planning log.
In the maintainer's words: "at that commit the carrier is a schematic review
draft. There is no PCB layout and there are no fabrication outputs yet, so
those cannot be imported." The files hold no credentials; the photos' EXIF
data was stripped and an absolute path in `review/carrier.xml` was made
relative before the push. "The source" below is that commit. No stage reads
the predecessor repository itself, whatever the App's token reaches when it
runs: the maintainer chose which files to publish and cleaned them first.

- AC-1. **The design files are moved unchanged.** Given the source, when the
  implementing PR is merged, then every file under `import/hardware/` is at
  `hardware/carrier/<the same relative path>` with the same bytes (so the
  schematic is `hardware/carrier/kicad/carrier/carrier.kicad_sch`, the
  predecessor's design brief is `hardware/carrier/README.md`, and the two
  `.gitignore` files of the source come along), and
  `import/notes/2026-09-19-carrier-pcb-planning.md` is at
  `hardware/carrier/notes/2026-09-19-carrier-pcb-planning.md` with the same
  bytes; `hardware/.gitkeep` is gone. Left out, and only these: the three
  files of AC-2. (The source holds no editor backup, lock or per-user state
  file; checked by the spec stage against its 24 files under
  `import/hardware/`.) Nothing under `import/firmware/` is moved. Nothing is
  regenerated, reformatted or re-exported; links inside the moved files that
  pointed at the predecessor's `firmware/` directory, at `../hardware/` from
  the planning log, or at a left-out file stay as they are and are named in
  the new README (AC-4, "Files"). No layout and no fabrication output is
  made up to stand in for the missing ones.
- AC-2. **The licence text, and what it does not cover.** `hardware/LICENSE`
  is the CERN Open Hardware Licence Version 2, Strongly Reciprocal,
  byte-identical to CERN's text: 13419 bytes, sha256
  `253ad3f89603e728abfa60c36fbcaf8225cf55c1eab12725f19fb3d74d647f3a`,
  fetched 2026-12-03 from
  `https://gitlab.com/ohwr/project/cernohl/-/wikis/uploads/819d71bea3458f71fba6cf4fb0f2de6b/cern_ohl_s_v2.txt`,
  which is where `https://ohwr.org/cern_ohl_s_v2.txt` now sends a browser
  (that address answers with an HTML redirect page, so a plain download of
  it is not the licence; the hash decides). Version 2 is the only version
  that carries the name CERN-OHL-S, so the product spec's "CERN-OHL-S" is
  SPDX `CERN-OHL-S-2.0` *(agent's call)*. The root `LICENSE` (Apache-2.0) is
  unchanged. Three files of the source are another party's work with no
  licence that lets this repository pass them on under CERN-OHL-S, and are
  left out *(agent's call: an open-hardware directory holds only what its
  licensor can license, and a file left out can be added later)*:
  `reference/C18077853.pdf` (the connector manufacturer's drawing) and
  `reference/dev-board-pinout.png` and `reference/dev-board-pinout.avif`
  (the devkit seller's pinout image). The README names each under "Files"
  with where to get it (the LCSC part number C18077853, and the image
  address the design brief gives). The local symbol library
  `Carrier.kicad_sym` holds one symbol, derived from KiCad's `74LS541`
  library symbol (the predecessor's KiCad README says so, and
  `tools/generate_schematic.py` shows how), which the KiCad libraries'
  licence allows inside a design under the design's own terms; the README's
  "Licence" section says so in one sentence.
- AC-3. **The notice.** The "Licence" section of `hardware/README.md` carries
  this notice, the form CERN's user guide gives; the holder is the author of
  the source commit and of the predecessor:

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

  followed by one line naming the SPDX identifier `CERN-OHL-S-2.0` and
  linking `LICENSE` beside it, by the sentence that everything under
  `hardware/` (the schematic tools included) is under this licence, and by
  AC-2's sentence on the symbol library.
- AC-4. **`hardware/README.md` names the board and what it is for.** It has
  these sections, in this order, each stating only what the source's files
  show; a fact they do not hold is written "not recorded", never guessed,
  and what the predecessor marks as proposed, assumed, candidate or
  unverified keeps that word:
  - *What this is*: the carrier for the LED panel, schematic revision A1, a
    review draft; that it takes the ESP32-S3-N16R8 devkit (the 42-pin board
    the design brief describes, two rows of 21) in two sockets and connects
    to one 128×64 HUB75E panel, P2.5, 1/32 scan, RGB (product spec section
    2) by a 16-way ribbon cable; that its files are in `hardware/carrier/`.
  - *Status*: a schematic review draft whose ERC report of 2026-09-19 shows
    no errors and no warnings; no PCB layout, no fabrication outputs and no
    manufactured board are in these files; the design gates the
    predecessor's brief and KiCad README leave open ("Unresolved before
    layout sign-off", "Additional electrical review gates", "Next steps and
    completion gates"), listed by name with a link to where each is
    described.
  - *Pin mapping*: AC-5.
  - *Design notes*: one paragraph each, with the reference designators and
    values the netlist gives, on (1) the level shifters: the two
    SN74AHCT541PWR buffers U1 and U2, supplied from the buffered 5 V rail,
    that take the fourteen signals from 3.3 V to 5 V; the 33 Ω series
    resistors R1 to R14 between the buffer outputs and the header; the 10 kΩ
    resistors R15 to R26 that hold the buffer inputs low (none on `A`, whose
    GPIO45 is a strapping pin); and R27, which pulls `OE` to the devkit's
    3.3 V so the panel stays blank, with the cases the KiCad README gives
    for it; (2) the protection: the fuse F1 (part not chosen: "TBD carrier
    fuse") between the harness 5 V of the power connector J4 and the buffer
    rail, and the LM66100DCKR U3 (the README's "proposed" reverse-current
    blocker) between the buffer rail and the devkit's 5 V pin with R28 on
    its status pin, with the power cases the KiCad
    README's "Carrier power circuit" section means them for; (3) the keyed
    HUB75 header: J3, sixteen pins in two rows of eight, a top-side male
    output header for the ribbon cable, the shrouded part
    `design-preparation.md` names as its candidate, that no footprint is
    assigned, and the orientation, pin 1, key and pitch checks the brief
    still asks for.
  - *Files*: what each top-level entry of `hardware/carrier/` is; that the
    project opens in KiCad 10.0.6; that there are no layout or fabrication
    files; the three files left out (AC-2) and where to get them; and that
    the design brief's links to `../firmware/` and the planning log's link
    to `../hardware/` pointed into the predecessor's tree, whose firmware is
    not in this repository.
  - *Provenance*: `char-matrix-dashboard` at
    `6b71a6e7652a0f6b9d462b4cb646abe227ecdd1c`, through the source commit,
    with what the maintainer changed before the push (EXIF data stripped,
    one path made relative), and the date of the move.
  - *Licence*: AC-3.
- AC-5. **The pin mapping.** The "Pin mapping" section opens with the
  sentence that the firmware's board definition takes its HUB75 pins from
  this table (product spec section 2), and has this one table:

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

  HUB75 pins 4 and 16 are ground. J1 is the devkit's left row and J2 its
  right row, numbered as the brief's "Dev-board header layout" table numbers
  them (antenna at the top). The values are those of the predecessor's
  design brief ("Existing signal mapping" and the header table), its
  firmware (`import/firmware/main.cpp`, `R1_PIN` to `OE_PIN`) and the netlist
  (`kicad/carrier/review/carrier.xml`: nets `MCU_<signal>` from the socket
  pin to the buffer input, `BUF_<signal>` from the buffer output to the
  series resistor, `PANEL_<signal>` from the resistor to J3), which agree on
  every row (checked by the spec stage, 2026-12-03). Given the implement
  stage finds a row the netlist contradicts, then it stops with a spec gap
  rather than choosing. Below the table: the devkit's other connections
  from the netlist (`DEV_5V` at J2.21, `DEV_3V3` at J1.2 and J1.21, ground
  at J1.1 and J2.1, the remaining socket pins unconnected, as a group), and
  the two cautions the brief records for the board definition: GPIO48 also
  drives the devkit's RGB LED, and GPIO45 is a strapping pin without a bias
  resistor.
- AC-6. Amended by [142-predecessor-freeze](../142-predecessor-freeze/spec.md) AC-1: once the maintainer confirmed the freeze, the "Predecessor" section also says the predecessor is frozen. **The root README states the licences.** In `README.md`: the layout
  line for `hardware/` reads `Carrier board design (CERN-OHL-S v2)`; the
  "Licence" section says the software is Apache-2.0 (`LICENSE`) and
  everything under `hardware/` is CERN-OHL-S v2 (`hardware/LICENSE`, with a
  link to `hardware/README.md`), without the words "added when the hardware
  files move in"; the "Predecessor" section keeps its text and adds one
  sentence: the carrier design that began there now lives in `hardware/`.
  It does not say the predecessor is frozen or archived, which is the
  sibling's to record once it has happened (AC-7). Nothing else in the file
  changes.
- AC-7. **The freeze is not this spec's** (maintainer answer, question
  #7076041741: "**Freeze:** not done yet. I will add the notice and archive
  char-matrix-dashboard after the hardware PR merges; ask for it then.").
  The option the maintainer chose reads: "Agents implement the import and
  request the remaining freeze when the hardware is available on main",
  and "completion still requires confirmation of the later freeze". Given
  any stage of this issue's chain, then it does not ask for the freeze,
  writes nothing to the predecessor, requests no credential for it and
  states nowhere that the freeze has happened. The asking and the record of
  its confirmation are the planned child `predecessor-freeze` of
  `docs/product-spec.md`, which this spec's PR adds with
  `after: specs/119-hardware-carrier-pcb/spec.md`, so the scheduler holds it
  `blocked` until issue #427 is done and the hardware is on `main`
  *(agent's call: no stage of a chain runs after its merge, so only another
  issue can ask "then"; asking before the merge would get an approval of
  something not yet due and leave nothing open to hold the confirmation)*.
  The pointer text it asks with is in section 4.
- AC-8. **Nothing else changes.** The implementing PR touches `hardware/`,
  the root `README.md`, `tools/hardware-check/`, `tools/README.md` (one
  bullet for the new package) and `pnpm-lock.yaml`, and nothing else. No
  file from `import/firmware/` appears in the PR, and the branch
  `hardware-import` is not deleted or changed.
- AC-9. **`pnpm test` holds the result in place.** A vitest test in
  `tools/hardware-check/` (a workspace package, picked up by the root
  `tools/**/*.test.ts` include, so no vitest configuration changes) asserts,
  reading the repository's files: `hardware/LICENSE` has the sha256 of AC-2;
  `hardware/README.md` has the seven sections of AC-4 in order and the
  notice of AC-3; its pin table has exactly the fourteen signals of AC-5
  with the HUB75 pin, GPIO, socket pin and buffer of each as AC-5 gives
  them; `hardware/carrier/kicad/carrier/carrier.kicad_sch`,
  `hardware/carrier/kicad/carrier/review/carrier.xml` and
  `hardware/carrier/README.md` exist; the three files of AC-2 and
  `hardware/.gitkeep` do not; no file with the extension `.kicad_pcb`,
  `.gbr` or `.drl` is under `hardware/` while the README's "Status" section
  says there is no layout (the test fails when one appears, so the README
  is corrected with it); the root `README.md` names `Apache-2.0`,
  `CERN-OHL-S v2` and `hardware/LICENSE` in its "Licence" section and does
  not contain "added when the hardware files move in".

## 4. Interfaces and files

- `hardware/LICENSE`: new, AC-2.
- `hardware/README.md`: new, AC-3 to AC-5.
- `hardware/carrier/`: new, the files of AC-1: 21 of the source's 24 files
  under `import/hardware/` and the planning log (about 22 MB, nearly all of
  it the six reference photos the design brief links to).
- `hardware/.gitkeep`: removed.
- `README.md`: the three places of AC-6.
- `tools/hardware-check/package.json`, `tools/hardware-check/test/`: new,
  AC-9 (a private workspace package named `@panelator/hardware-check`, no
  runtime dependency).
- `tools/README.md`: one bullet for `hardware-check/`.
- `pnpm-lock.yaml`: the new workspace package's entry.

No sensitive path is touched: the root test configuration already picks up
a new package under `tools/`, so none of the test wiring changes.

The pointer block for the predecessor's `README.md`, to be placed above
everything else in that file. It is the text the sibling
`predecessor-freeze` asks the maintainer with (AC-7); this spec's
implementation does nothing with it:

```
> **This repository is frozen.** The project continues as
> [panelator](https://github.com/adam26davidson/panelator), an open-source,
> fully configurable LED dashboard for the same panel. The carrier design is
> maintained there, in
> [`hardware/`](https://github.com/adam26davidson/panelator/tree/main/hardware),
> under CERN-OHL-S v2. Nothing here is developed further; issues and pull
> requests belong in panelator.
```

## 5. Verification

- `pnpm test` from the repository root passes, with the test of AC-9 in it.
- Byte identity (AC-1), by the implement stage and again by the review:
  `git ls-tree -r a52a4008dc29f180360e3469112c4bf258a08005:import/hardware`
  and `git ls-tree -r HEAD:hardware/carrier` list the same paths with the
  same blob ids, apart from the three files of AC-2 on the one side and
  `notes/` on the other, whose one file has the blob id of
  `a52a4008dc29f180360e3469112c4bf258a08005:import/notes/2026-09-19-carrier-pcb-planning.md`.
- The pin table (AC-5), by the review: three signals chosen by the reviewer
  are traced in `review/carrier.xml` from the socket pin through the buffer
  and the series resistor to the HUB75 header pin, and agree with the table.
- `git diff --stat origin/main...HEAD` lists only the paths of AC-8.
- No comment of the implementing chain on issue #427 asks for the freeze
  (AC-7).

## 6. Open decisions

None.
