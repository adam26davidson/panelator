#!/usr/bin/env python3
"""Export a 1:1 mechanical review PDF from the actual local KiCad footprints.

Creates a temporary unconnected board solely for plotting, not a carrier layout.
Requires pcbnew and kicad-cli. Print at actual size; verify both calibration bars.
"""
from pathlib import Path
import subprocess
import tempfile
import pcbnew as pcb
ROOT=Path(__file__).resolve().parents[1]
PROJECT=ROOT/'kicad/carrier'
b=pcb.BOARD()
def xy(x,y): return pcb.VECTOR2I(pcb.FromMM(x),pcb.FromMM(y))
def text(s,x,y,size=1.4):
    t=pcb.PCB_TEXT(b); t.SetText(s); t.SetPosition(xy(x,y))
    t.SetTextSize(xy(size,size)); t.SetTextThickness(pcb.FromMM(.15))
    t.SetLayer(pcb.Dwgs_User); b.Add(t)
def line(x1,y1,x2,y2):
    l=pcb.PCB_SHAPE(b); l.SetShape(pcb.SHAPE_T_SEGMENT)
    l.SetStart(xy(x1,y1)); l.SetEnd(xy(x2,y2)); l.SetWidth(pcb.FromMM(.15))
    l.SetLayer(pcb.Dwgs_User); b.Add(l)
for ref,name,x,y in [
 ('J1','HongCheng_HC-PM254-8.5H-1x21PZ_1x21_P2.54mm_Vertical',60,70),
 ('J2','HongCheng_HC-PM254-8.5H-1x21PZ_1x21_P2.54mm_Vertical',85.4,70),
 ('J3','OnShore_302-S161_2x08_P2.54mm_Vertical',130,80),
 ('J4','Bossie_BX-VH3.96-4PLT_1x04_P3.96mm_Vertical_SMD',130,115)]:
    fp=pcb.FootprintLoad(str(PROJECT/'Carrier.pretty'),name)
    fp.SetReference(ref); fp.Value().SetVisible(False); fp.SetPosition(xy(x,y)); b.Add(fp)
    for p in fp.Pads():
        if p.GetNumber():
            px,py=pcb.ToMM(p.GetPosition().x),pcb.ToMM(p.GetPosition().y)
            # Label socket rows outside the mating area; HUB and power below/above.
            if ref in ('J1','J2'): text(p.GetNumber(),px+3,py,.8)
            elif ref=='J3': text(p.GetNumber(),px,py+(1.6 if int(p.GetNumber())%2 else -1.6),.8)
            else: text(p.GetNumber(),px,py-3.8,.8)
text('CONNECTOR FIT CHECK - TOP VIEW - NOT A PCB LAYOUT',112,38,2)
text('Print at 100% / Actual size. Disable Fit to page. Check both 50 mm bars.',112,44)
text('J1 / J2: 21 positions, 2.54 mm pitch, 25.4 mm row spacing (assumed)',105,51)
text('ANTENNA / pin 1 ends',72.7,61)
text('USB / pin 21 ends',72.7,131)
text('J3: keyed 16-pin HUB75',140,66)
text('Key on odd-numbered row',140,91)
text('J4: 3.96 mm pitch / 11.88 mm span',145,103)
text('Body outline approximate; polarity unverified',145,133,1.1)
text('Hong Cheng C41376160 sockets; mating depth pending. Paper checks spacing only.',112,145)
text('Power plug requires physical sample fit and continuity check before ordering.',112,150)
line(55,160,105,160); line(55,158,55,162); line(105,158,105,162)
text('50 mm horizontal',80,166)
line(190,70,190,120); line(188,70,192,70); line(188,120,192,120)
text('50 mm vertical',190,140,1.1)
with tempfile.TemporaryDirectory(prefix='carrier-fit-') as tmp:
    src=Path(tmp)/'connector-fit-check.kicad_pcb'
    pcb.SaveBoard(str(src),b)
    subprocess.run(['kicad-cli','pcb','export','pdf','--mode-single','--scale','1',
        '--black-and-white','--exclude-value','--layers','F.Cu,F.SilkS,Dwgs.User',
        '-o',str(PROJECT/'review/connector-fit-check.pdf'),str(src)],check=True)
print('Exported review/connector-fit-check.pdf at 1:1.')
