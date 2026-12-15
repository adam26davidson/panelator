#!/usr/bin/env python3
"""Generate project connector footprints from archived manufacturer drawings.

No third-party modules; does not regenerate the schematic or edit a routed PCB.
Coordinates are component-side, mm, +Y down. See hardware/connectors.md.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'kicad/carrier'
LIB = OUT / 'Carrier.pretty'
LIB.mkdir(exist_ok=True)

def q(s): return json.dumps(s)
def line(x1,y1,x2,y2,layer='F.Fab',width=.1):
    return f'(fp_line (start {x1} {y1}) (end {x2} {y2}) (stroke (width {width}) (type solid)) (layer "{layer}"))'
def rect(x1,y1,x2,y2,layer='F.Fab',width=.1):
    return '\n'.join(line(*v,layer,width) for v in [(x1,y1,x2,y1),(x2,y1,x2,y2),(x2,y2,x1,y2),(x1,y2,x1,y1)])
def pad(n,x,y,w,h,drill=None):
    kind='thru_hole' if drill else 'smd'
    shape='rect' if not drill or n==1 else 'circle'
    layers='"*.Cu" "*.Mask"' if drill else '"F.Cu" "F.Paste" "F.Mask"'
    hole=f'(drill {drill})' if drill else ''
    return f'(pad "{n}" {kind} {shape} (at {x} {y}) (size {w} {h}) {hole} (layers {layers}))'
def write(name,description,attr,geometry,ref_y,value_y):
    text=f'''(footprint "{name}" (version 20241229) (generator "connector_drawings")
      (layer "F.Cu") (descr {q(description)}) (attr {attr})
      (fp_text reference "REF**" (at 0 {ref_y}) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
      (fp_text value "{name}" (at 0 {value_y}) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
      {geometry}
    )\n'''
    (LIB/f'{name}.kicad_mod').write_text(text)

# Hong Cheng C41376160 rev A: recommended 1.02 mm holes.
# Table B=53.34, actual body length B+0.4=53.74; width 2.4, height 8.5.
# Origin at first pin; project numbering increases toward USB end.
socket='HongCheng_HC-PM254-8.5H-1x21PZ_1x21_P2.54mm_Vertical'
g=[pad(i+1,0,round(i*2.54,4),1.8,1.8,1.02) for i in range(21)]
g += [rect(-1.2,-1.47,1.2,52.27),rect(-1.35,-1.62,1.35,52.42,'F.SilkS',.12),
      rect(-1.8,-2.15,1.8,52.95,'F.CrtYd',.05),line(-2.1,0,-1.6,0,'F.SilkS',.2)]
write(socket,'Hong Cheng HC-PM254-8.5H-1x21PZ / C41376160; rev A; physical mating engagement pending','through_hole','\n'.join(g),-3.2,54)

# On Shore 302-S rev E: pad 1 lower left, odd row at key side.
# 16 contacts: length 27.98, width envelope 9.10, pin span 17.78.
hub='OnShore_302-S161_2x08_P2.54mm_Vertical'
g=[]
for i in range(8):
    g += [pad(2*i+1,round(i*2.54,4),0,1.8,1.8,1.1),pad(2*i+2,round(i*2.54,4),-2.54,1.8,1.8,1.1)]
g += [rect(-5.1,-5.82,22.88,3.28),rect(-5.25,-5.97,23.03,3.43,'F.SilkS',.12),
      rect(-5.85,-6.6,23.65,4.05,'F.CrtYd',.05),
      rect(6.64,2.28,11.14,3.28),line(6.64,3.6,11.14,3.6,'F.SilkS',.2),
      line(-1.7,0,-2.3,-.5,'F.SilkS',.15),line(-2.3,-.5,-2.3,.5,'F.SilkS',.15),line(-2.3,.5,-1.7,0,'F.SilkS',.15)]
write(hub,'On Shore 302-S161 / C17665511; rev E; key on odd-numbered row (+Y)','through_hole','\n'.join(g),-7.5,5.5)

# Bossie component-side land drawing rev A. Origin at pad 1 land centre.
# Contact lands 2.5x6. Retention inner edge 2.7 beyond end contact centre:
# retention centre offset = 2.7 + 1.5/2 = 3.45.
# Retention Y = 6/2 + 1 gap + 3/2 = 5.5.
# Drawing does NOT define precise body-to-land registration. Reserve generously;
# approximate envelope only on Dwgs.User, not a precision F.Fab/3D model.
power='Bossie_BX-VH3.96-4PLT_1x04_P3.96mm_Vertical_SMD'
g=[pad(i+1,round(i*3.96,4),0,2.5,6) for i in range(4)]
g += [pad('',-3.45,5.5,1.5,3),pad('',15.33,5.5,1.5,3),
      rect(-3.96,-2.5,15.84,6.8,'Dwgs.User'),
      rect(-4.75,-4,16.75,10.5,'F.CrtYd',.05),
      line(-3.1,-3,-3.1,-1.5,'F.SilkS',.15),line(-3.1,-3,-1.6,-3,'F.SilkS',.15)]
write(power,'Bossie BX-VH3.96-4PLT / C18077853; rev A lands; mechanical tabs unnumbered; body registration and polarity pending','smd','\n'.join(g),-5.2,12)
(OUT/'fp-lib-table').write_text('''(fp_lib_table
  (lib (name "Carrier") (type "KiCad") (uri "${KIPRJMOD}/Carrier.pretty") (options "") (descr "Project connector footprints; see hardware/connectors.md"))
)\n''')
print('Generated 3 connector footprints and project fp-lib-table.')
