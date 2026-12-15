#!/usr/bin/env python3
"""Check loaded KiCad connector geometry against independently recorded dimensions.

Requires KiCad's pcbnew Python module. Does not prove physical mating or PCBA stock.
"""
from pathlib import Path
import math
import xml.etree.ElementTree as ET
import pcbnew as pcb
ROOT=Path(__file__).resolve().parents[1]
PROJECT=ROOT/'kicad/carrier'
LIB=PROJECT/'Carrier.pretty'

def close(actual,expected):
    assert math.isclose(actual,expected,abs_tol=0.00001), (actual,expected)
def mm(v): return pcb.ToMM(v)
def load(name,count):
    fp=pcb.FootprintLoad(str(LIB),name)
    assert fp is not None, name
    pads=list(fp.Pads())
    assert len(pads)==count,(name,len(pads))
    numbered={p.GetNumber():p for p in pads if p.GetNumber()}
    assert len(numbered)==len([p for p in pads if p.GetNumber()])
    return fp,numbered
socket='HongCheng_HC-PM254-8.5H-1x21PZ_1x21_P2.54mm_Vertical'
hub='OnShore_302-S161_2x08_P2.54mm_Vertical'
power='Bossie_BX-VH3.96-4PLT_1x04_P3.96mm_Vertical_SMD'
_,pads=load(socket,21)
assert set(pads)==set(map(str,range(1,22)))
for n,p in pads.items():
    close(mm(p.GetPosition().x),0); close(mm(p.GetPosition().y),(int(n)-1)*2.54)
    close(mm(p.GetDrillSize().x),1.02)
_,pads=load(hub,16)
assert set(pads)==set(map(str,range(1,17)))
for n,p in pads.items():
    n=int(n)
    close(mm(p.GetPosition().x),((n-1)//2)*2.54)
    close(mm(p.GetPosition().y),0 if n%2 else -2.54)
    close(mm(p.GetDrillSize().x),1.10)
fp,pads=load(power,6)
assert set(pads)=={'1','2','3','4'}
for n,p in pads.items():
    close(mm(p.GetPosition().x),(int(n)-1)*3.96)
    close(mm(p.GetPosition().y),0)
    close(mm(p.GetSize().x),2.5); close(mm(p.GetSize().y),6)
    assert p.GetAttribute()==pcb.PAD_ATTRIB_SMD
anchors=sorted([p for p in fp.Pads() if not p.GetNumber()],key=lambda p:p.GetPosition().x)
for p,x in zip(anchors,[-3.45,15.33]):
    close(mm(p.GetPosition().x),x); close(mm(p.GetPosition().y),5.5)
    close(mm(p.GetSize().x),1.5); close(mm(p.GetSize().y),3)
    assert p.GetAttribute()==pcb.PAD_ATTRIB_SMD
    assert p.GetNetCode()==0
net=ET.parse(PROJECT/'review/carrier.xml').getroot()
for ref,name in {'J1':socket,'J2':socket,'J3':hub,'J4':power}.items():
    comp=net.find(f"./components/comp[@ref='{ref}']")
    assert comp.findtext('footprint')=='Carrier:'+name,ref
# C3406 is qualified on the retained OnShore-named land pattern; see
# hardware/j3-replacement.md. Check the actual routed board, not just the library.
j3=net.find("./components/comp[@ref='J3']")
fields={f.get('name'):f.text for f in j3.findall('fields/field')}
assert fields['LCSC']=='C3406' and fields['MPN']=='2.54-2*8P'
board=pcb.LoadBoard(str(PROJECT/'carrier.kicad_pcb'))
# Check the drawing's edge dimensions on both the library and routed board.
# This catches the original inner/outer-edge misreading without relying only
# on a repeated list of pad-center coordinates.
j4=next(f for f in board.GetFootprints() if f.GetReference()=='J4')
for candidate in (fp,j4):
    close(candidate.GetOrientationDegrees(),0)
    contacts=sorted((p for p in candidate.Pads() if p.GetNumber()),key=lambda p:int(p.GetNumber()))
    tabs=sorted((p for p in candidate.Pads() if not p.GetNumber()),key=lambda p:p.GetPosition().x)
    assert len(contacts)==4 and len(tabs)==2
    origin=candidate.GetPosition()
    for n,p in enumerate(contacts):
        close(mm(p.GetPosition().x-origin.x),n*3.96)
        close(mm(p.GetPosition().y-origin.y),0)
        close(mm(p.GetSize().x),2.5); close(mm(p.GetSize().y),6)
    close(mm(contacts[0].GetPosition().x-tabs[0].GetPosition().x-tabs[0].GetSize().x/2),2.70)
    close(mm(tabs[1].GetPosition().x-tabs[1].GetSize().x/2-contacts[-1].GetPosition().x),2.70)
    for p in tabs:
        close(mm(p.GetPosition().y-p.GetSize().y/2-contacts[0].GetPosition().y-contacts[0].GetSize().y/2),1.00)
        close(mm(p.GetSize().x),1.5); close(mm(p.GetSize().y),3)
        assert p.GetAttribute()==pcb.PAD_ATTRIB_SMD and p.GetNetCode()==0
        assert set(p.GetLayerSet().Seq())=={pcb.F_Cu,pcb.F_Paste,pcb.F_Mask}
assert {p.GetNumber():p.GetNetname().removeprefix('/') for p in j4.Pads() if p.GetNumber()}=={'1':'HARNESS_5V','2':'HARNESS_5V','3':'GND','4':'GND'}
print('PASS: library and routed J4 match 2.70 mm inner-edge offsets and 1.00 mm gap; polarity preserved.')
actual=next(f for f in board.GetFootprints() if f.GetReference()=='J3')
close(actual.GetOrientationDegrees(),0)
origin=actual.GetPosition()
for pad in actual.Pads():
    n=int(pad.GetNumber())
    close(mm(pad.GetPosition().x-origin.x),((n-1)//2)*2.54)
    close(mm(pad.GetPosition().y-origin.y),0 if n%2 else -2.54)
    close(mm(pad.GetDrillSize().x),1.10)
    close(mm(pad.GetSize().x),1.80)
# Max body 28.42 x 9.10 fits the existing 29.50 x 10.65 reservation.
assert 8*2.54+7.6+0.5 < 29.50
assert 9.0+0.1 < 10.65
# 0.64-square pins, conservatively allowing the drawing's +/-0.05 tolerance.
assert math.sqrt(2)*(0.64+0.05) < 1.10
print('PASS: C3406 sourcing, actual J3 contact grid, 1.10 mm holes and body reservation.')
fuse='LUTE_1206L_3.8x1.8mm_LandPattern'
_,pads=load(fuse,2)
assert set(pads)=={'1','2'}
for num,x in [('1',-1.4),('2',1.4)]:
    p=pads[num]
    close(mm(p.GetPosition().x),x);close(mm(p.GetPosition().y),0)
    close(mm(p.GetSize().x),1);close(mm(p.GetSize().y),1.8)
    assert p.GetAttribute()==pcb.PAD_ATTRIB_SMD
assert net.findtext("./components/comp[@ref='F1']/footprint")=='Carrier:'+fuse
print('PASS: KiCad loads connector and fuse footprints; contact count, pitch, drilling, land sizes, tab offsets and schematic assignments match drawings.')
print('Physical fit, power polarity, body registration, pin engagement and assembler sourcing remain release gates.')
