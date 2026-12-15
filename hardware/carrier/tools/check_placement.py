#!/usr/bin/env python3
"""Validate the routed board against schematic connectivity and mechanics."""
from pathlib import Path
import json
import math
import xml.etree.ElementTree as ET
import pcbnew as pcb
P=Path(__file__).resolve().parents[1]/'kicad/carrier'
b=pcb.LoadBoard(str(P/'carrier.kicad_pcb'))
xml=ET.parse(P/'review/carrier.xml').getroot()
fps={f.GetReference():f for f in b.GetFootprints()}
components={c.get('ref'):c for c in xml.findall('./components/comp')}
testpoints={'TP1':'/+5V_BUF','TP2':'/DEV_5V','TP3':'/DEV_3V3','TP4':'/GND','TP5':'/PANEL_OE'}
assert set(fps)==set(components)|{'H1','H2','H3','H4'}|set(testpoints)
for ref,net in testpoints.items():
 f=fps[ref]
 assert f.GetAttributes() & pcb.FP_BOARD_ONLY
 assert f.GetAttributes() & pcb.FP_EXCLUDE_FROM_BOM
 assert f.GetAttributes() & pcb.FP_EXCLUDE_FROM_POS_FILES
 assert f.GetLayer()==pcb.F_Cu
 assert len(list(f.Pads()))==1
 assert list(f.Pads())[0].GetNetname()==net
for ref,c in components.items():
 f=fps[ref];assert f.GetLayer()==pcb.F_Cu,ref
 fid=f.GetFPID()
 assert str(fid.GetLibNickname())+':'+str(fid.GetLibItemName())==c.findtext('footprint'),ref
 assert f.GetValue()==c.findtext('value'),ref
for net in xml.findall('./nets/net'):
 for node in net.findall('node'):
  ref,pin=node.get('ref'),node.get('pin')
  pads=[p for p in fps[ref].Pads() if p.GetNumber()==pin]
  assert len(pads)==1,(ref,pin)
  assert pads[0].GetNetname()==net.get('name'),(ref,pin)
def mm(n):return pcb.ToMM(n)
def close(a,b):assert math.isclose(a,b,abs_tol=.00001),(a,b)
close(mm(fps['J2'].GetPosition().x-fps['J1'].GetPosition().x),25.4)
for ref in ['J1','J2']:
 pads={p.GetNumber():p for p in fps[ref].Pads()}
 close(mm(pads['21'].GetPosition().y-pads['1'].GetPosition().y),50.8)
 close(mm(pads['1'].GetPosition().y),115)
for ref,x,y in [('H1',105,120),('H2',185,120),('H3',105,165),('H4',185,165)]:
 f=fps[ref];close(mm(f.GetPosition().x),x);close(mm(f.GetPosition().y),y)
 pad=list(f.Pads())[0];close(mm(pad.GetDrillSize().x),3.2)
 assert pad.GetAttribute()==pcb.PAD_ATTRIB_NPTH
 assert f.GetAttributes() & pcb.FP_BOARD_ONLY
 # Keep component geometry out of the entire 8 x 8 mm mounting reservation.
 for r in list(components)+list(testpoints):
  box=fps[r].GetBoundingBox(False,False)
  assert (mm(box.GetRight())<=x-4 or mm(box.GetLeft())>=x+4 or
          mm(box.GetBottom())<=y-4 or mm(box.GetTop())>=y+4),(ref,r,'mounting clearance')
assert b.GetCopperLayerCount()==2
close(mm(b.GetDesignSettings().GetBoardThickness()),1.6)
assert b.Tracks().size()>0,'Expected the routed board.'
ground_zones=[z for z in b.Zones() if not z.GetIsRuleArea() and z.GetNetname()=='/GND']
assert {z.GetLayer() for z in ground_zones}=={pcb.F_Cu,pcb.B_Cu}
d=json.loads((P/'review/placement-drc.json').read_text())
assert not d['violations'],d['violations']
assert not d['schematic_parity'],d['schematic_parity']
assert not d['unconnected_items'],d['unconnected_items']
print(f"PASS: {len(components)} schematic parts, exact pad nets, top-side placement, socket spacing and four M3 mounts.")
print('PASS: five board-only probe pads, ground fills on both layers, zero DRC violations, zero schematic mismatches and zero unconnected items.')
