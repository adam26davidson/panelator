#!/usr/bin/env python3
"""Create an UNROUTED A2 carrier placement from the checked schematic XML.

Refuses to overwrite a board unless --replace is supplied. Regeneration discards
manual placement/routing edits. No fabrication files are produced.
"""
import argparse
from pathlib import Path
import re
import xml.etree.ElementTree as ET
import pcbnew as pcb

ROOT=Path(__file__).resolve().parents[1]
PROJECT=ROOT/'kicad/carrier'
DEST=PROJECT/'carrier.kicad_pcb'
args=argparse.ArgumentParser(description=__doc__)
args.add_argument('--replace',action='store_true')
opt=args.parse_args()
if DEST.exists() and not opt.replace:
    raise SystemExit('Board already exists; preserve edits or explicitly use --replace.')
xml=ET.parse(PROJECT/'review/carrier.xml').getroot()
b=pcb.BOARD();b.SetCopperLayerCount(2);b.GetDesignSettings().SetBoardThickness(pcb.FromMM(1.6))
def xy(x,y):return pcb.VECTOR2I(pcb.FromMM(x),pcb.FromMM(y))
def line(x1,y1,x2,y2,layer=pcb.Dwgs_User,width=.15):
    s=pcb.PCB_SHAPE(b);s.SetShape(pcb.SHAPE_T_SEGMENT);s.SetStart(xy(x1,y1));s.SetEnd(xy(x2,y2));s.SetLayer(layer);s.SetWidth(pcb.FromMM(width));b.Add(s)
def rect(x1,y1,x2,y2,layer=pcb.Dwgs_User):
    for a,c in [((x1,y1),(x2,y1)),((x2,y1),(x2,y2)),((x2,y2),(x1,y2)),((x1,y2),(x1,y1))]:line(*a,*c,layer)
def text(value,x,y,size=1,layer=pcb.Dwgs_User,angle=0):
    t=pcb.PCB_TEXT(b);t.SetText(value);t.SetPosition(xy(x,y));t.SetTextSize(xy(size,size));t.SetTextThickness(pcb.FromMM(.15));t.SetTextAngle(pcb.EDA_ANGLE(angle,pcb.DEGREES_T));t.SetLayer(layer);b.Add(t)
def keepout(x1,y1,x2,y2,name):
    z=pcb.ZONE(b);z.SetIsRuleArea(True);z.SetZoneName(name)
    layers=pcb.LSET();layers.AddLayer(pcb.F_Cu);layers.AddLayer(pcb.B_Cu);z.SetLayerSet(layers)
    for method in ('SetDoNotAllowTracks','SetDoNotAllowVias','SetDoNotAllowPads','SetDoNotAllowZoneFills','SetDoNotAllowFootprints'):getattr(z,method)(not (name.startswith('H') and method in ('SetDoNotAllowPads','SetDoNotAllowFootprints')))
    o=z.Outline();o.NewOutline()
    for x,y in [(x1,y1),(x2,y1),(x2,y2),(x1,y2)]:o.Append(pcb.FromMM(x),pcb.FromMM(y))
    b.Add(z)

positions={'J1':(115,115,0),'J2':(140.4,115,0),'J3':(155,108,0),'J4':(163,122,0),
'U1':(153,139,0),'U2':(153,154,0),'U3':(177,143,0),'U4':(173,135,0),'U5':(177,155,0),
'F1':(182,133,0),'D1':(166,161,0),
'C1':(169,143,0),'C2':(158.5,134.5,90),'C3':(158.5,149.5,90),
'C4':(181,143,90),'C5':(149,132.5,90),'C6':(149,147.5,90),'C7':(177,151.5,0),'C8':(169,135,90),
'R27':(145.5,158,90),'R28':(177,147,0),'R29':(171,161,0),'R30':(173,139,0),
'R31':(181,137,90),'R32':(145.5,162,90),'R33':(149,161.5,90)}
for n in range(1,9):positions[f'R{n}']=(162,134.5+(n-1)*1.7,0)
for n in range(9,15):positions[f'R{n}']=(162,150+(n-9)*1.7,0)
for n in range(15,27):positions[f'R{n}']=(145.5,127+(n-15)*2.5,0)

nets={}
for n in xml.findall('./nets/net'):
    name=n.get('name');obj=pcb.NETINFO_ITEM(b,name);b.Add(obj);nets[name]=obj
padnets={(nd.get('ref'),nd.get('pin')):nets[n.get('name')] for n in xml.findall('./nets/net') for nd in n.findall('node')}
root_uuid=re.search(r'\(uuid ([\w-]+)\)',(PROJECT/'carrier.kicad_sch').read_text())[1]
for comp in xml.findall('./components/comp'):
    ref=comp.get('ref');lib,name=comp.findtext('footprint').split(':',1)
    library=PROJECT/'Carrier.pretty' if lib=='Carrier' else Path('/usr/share/kicad/footprints')/(lib+'.pretty')
    fp=pcb.FootprintLoad(str(library),name)
    if not fp:raise RuntimeError((ref,library,name))
    fp.SetFPID(pcb.LIB_ID(lib,name));fp.SetReference(ref);fp.SetValue(comp.findtext('value'))
    for field in comp.findall('./fields/field'):
        fp.SetField(field.get('name'),field.text or '')
        fp.GetField(field.get('name')).SetVisible(False)
    path=pcb.KIID_PATH();path.push_back(pcb.KIID(root_uuid));path.push_back(pcb.KIID(comp.findtext('tstamps')));fp.SetPath(path)
    x,y,a=positions[ref];fp.SetOrientationDegrees(a);fp.SetPosition(xy(x,y))
    fp.Value().SetVisible(False);fp.Reference().SetVisible(False)
    b.Add(fp)
    for pad in fp.Pads():
        net=padnets.get((ref,pad.GetNumber()))
        if net:pad.SetNet(net)
    # References on fab for review; silk labels are separate and intentionally sparse.
    fp.Reference().SetLayer(pcb.F_Fab);fp.Reference().SetVisible(True)
    fp.Reference().SetTextSize(xy(.7,.7));fp.Reference().SetTextThickness(pcb.FromMM(.12))
    fp.Reference().SetPosition(xy(x,y-1.2 if ref.startswith(('R','C','D','F')) else y))

# Board coordinates: overall 90 x 70, with a 36 x 13 antenna-end cutout.
outline=[(100,100),(110,100),(110,113),(146,113),(146,100),(190,100),(190,170),(100,170)]
for a,c in zip(outline,outline[1:]+outline[:1]):line(*a,*c,pcb.Edge_Cuts,.05)
for ref,x,y in [('H1',105,120),('H2',185,120),('H3',105,165),('H4',185,165)]:
    fp=pcb.FootprintLoad('/usr/share/kicad/footprints/MountingHole.pretty','MountingHole_3.2mm_M3')
    fp.SetFPID(pcb.LIB_ID('MountingHole','MountingHole_3.2mm_M3'))
    fp.SetReference(ref);fp.SetValue('M3 / 3.2mm NPTH');fp.SetPosition(xy(x,y));b.Add(fp)
    fp.SetAttributes(fp.GetAttributes() | pcb.FP_EXCLUDE_FROM_BOM | pcb.FP_BOARD_ONLY | pcb.FP_EXCLUDE_FROM_POS_FILES)
    fp.Value().SetVisible(False);fp.Reference().SetVisible(False)
    # 8 mm screw-head/standoff clearance square, all copper layers.
    keepout(x-4,y-4,x+4,y+4,ref+' hardware clearance 8mm')
# Native no-copper/no-components region beneath the approximate antenna end.
keepout(110.5,100.5,145.5,112.5,'Antenna cutout: confirm exact module geometry')
# Approximate envelope ONLY: 27.8 x 65; assumed pin-1-to-top 10 mm.
rect(113.8,105,141.6,170)
text('DEV BOARD ~27.8 x 65',127.7,140,1)
text('USB END - CHECK OFFSET',127.7,174,1)
text('ANTENNA - OPEN CUTOUT',128,102,1)
text('25.40 mm socket centers',127.7,180,1)
line(115,177,140.4,177);line(115,175.5,115,178.5);line(140.4,175.5,140.4,178.5)
text('HUB75 / PANEL OUT',166,115,1,pcb.F_SilkS)
text('5V INPUT',171,117,1,pcb.F_SilkS)
text('POWER OFF BEFORE CHANGING CABLES',105,143,.8,pcb.F_SilkS,90)
text('POWER OFF BEFORE CHANGING CABLES',153,98,.9)
text('DISCONNECT J4 BEFORE USB',167,168,.8,pcb.F_SilkS)
text('A2 PLACEMENT / UNROUTED',145,91,1.6)
text('90 x 70 mm; M3 hole grid 80 x 45 mm',145,94,1)
text('Print 100% / Actual size. Approximate dev-board outline; confirm fit.',145,187,1)
line(100,194,150,194);line(100,192,100,196);line(150,192,150,196);text('50 mm',125,199,1)
line(197,115,197,165);line(195,115,199,115);line(195,165,199,165);text('50 mm',198,170,1)
# Frame-relative mounting coordinates remain valid even if electronics move.
text('Hole centers from board top-left: (5,20), (85,20), (5,65), (85,65) mm',145,203,1)
b.BuildConnectivity();pcb.SaveBoard(str(DEST),b)
print(f'Created {DEST}: {len(positions)} electrical parts + 4 board-only mounts; UNROUTED.')
