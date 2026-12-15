# Carrier 3D models — refreshed 2026-09-24

[3D render](kicad/carrier/review/carrier-3d.png) ·
STEP visualization (generate locally as below)

The native KiCad board now resolves models for **50 of its 52 circuit components**.
This is a partial visualization of the routed board, not a complete enclosure
fit model. **J4 (power connector), F1 (PTC), the dev board, mating cable plugs and
mounting hardware are absent.** Empty space at these locations is not available
space for the printed assembly. The mounting holes remain present in the PCB body.

| Components | Model source | Confidence / intended use |
|---|---|---|
| 33 resistors, 8 capacitors, 5 ICs, D1 | Installed KiCad 10 package STEP models, already linked by their footprints | Standard package representations, not exact manufacturer-supplied part models; useful for orientation and approximate component envelope |
| J1, J2 | KiCad `PinSocket_1x21_P2.54mm_Vertical.step` | Generic socket visual substitute; does not establish Hong Cheng body height, end-wall dimensions, engagement or assembled dev-board height |
| J3 | KiCad `IDC-Header_2x08_P2.54mm_Vertical.step` | Generic shrouded-header visual substitute; contact grid aligned, body/latch dimensions not certified for selected BOOMELE C3406 |
| J4, F1, dev board | No attached model | Exact usable files not established in this pass; do not substitute another ESP32 board's dimensions |

Models use `${KICAD10_3DMODEL_DIR}`. In this environment it resolves to
`/usr/share/kicad/3dmodels`. The original library models are not copied into the
repository. The STEP export embeds their geometry for viewing in mechanical CAD;
its origin is the board's upper-left (native board coordinate 100,100 mm). Note
that STEP uses a right-handed axis system; do not assume its Y direction matches
the PCB editor's downward-positive Y. Use the actual holes to align a bracket.

The connector models are attached to both the project-local footprints and their
instances on the native board. No pads, nets, placement positions or rotations
were changed. The generic IDC model uses -90° about model Z: its standard
footprint has pin 2 along +X / pin 3 along +Y in PCB coordinates, whereas our
local footprint has pin 2 along -Y / pin 3 along +X. Socket models need no rotation.
Do not change the verified land pattern merely to match a downloaded 3D body.

J3 changed to C3406 on 2026-09-30. The existing generic model and September 24
render/STEP remain approximate visualizations; see [replacement dimensions](j3-replacement.md).

## Historical search findings

- [On Shore manufacturer page](https://www.on-shore.com/part/302-s-interconnect-shrouded-box-header-straight/)
  has a 3D model request/download route.
- [Component Search Engine's exact 302-S161 listing](https://componentsearchengine.com/part-view/302-S161/On-Shore%20Technology%2C%20Inc)
  advertises a model. No file from that listing was downloaded or validated here.
- English and Chinese searches for the exact Hong Cheng and Bossie part numbers
  did not establish a directly usable exact STEP download. The
  [Bossie listing](https://item.szlcsc.com/19218254.html) supplies dimensions and
  a drawing, not evidence that an exact downloadable STEP was obtained.
- No verified model of the exact 42-pin UICPAL ESP32-S3 clone was found.
  Its approximate 2D envelope remains documented in [placement.md](placement.md).

The useful next mechanical work is to obtain exact connector CAD or construct
clearly marked dimensioned envelopes from the saved drawings, and measure the
actual socket/dev-board stack. A generic socket model must not determine the
printed enclosure's vertical clearances.

## Reproduce

```sh
# Reapply the three connector model references; preserves layout/net assignments:
python3 hardware/carrier/tools/attach_3d_models.py
bash hardware/carrier/tools/review_placement.sh

kicad-cli pcb render hardware/carrier/kicad/carrier/carrier.kicad_pcb \
  -D KICAD10_3DMODEL_DIR=/usr/share/kicad/3dmodels \
  --width 1500 --height 1000 --rotate '35,0,25' --background opaque --quality high \
  -o hardware/carrier/kicad/carrier/review/carrier-3d.png
kicad-cli pcb export step hardware/carrier/kicad/carrier/carrier.kicad_pcb \
  -D KICAD10_3DMODEL_DIR=/usr/share/kicad/3dmodels --user-origin 100x100mm --force \
  -o hardware/carrier/kicad/carrier/review/carrier-visualization.step
```

Reapply model references after regenerating the connector libraries; the connector
footprint generator does not supply these optional visual models. Refresh render
and STEP after placement changes. None of these outputs is a manufacturing release.
