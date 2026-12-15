#!/usr/bin/env python3
"""Check A2 selected protection parts and static design-envelope arithmetic.

This is not a transient, thermal or fault simulation. Formula source:
TI TPS2553 SLVS841F section 9.5; fuse derating: LUTE 1206L Rev 2020 p6.
"""
from pathlib import Path
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
xml = ET.parse(root/'kicad/carrier/review/carrier.xml').getroot()
components = {c.get('ref'): c for c in xml.findall('./components/comp')}
def field(ref, name):
    return components[ref].findtext(f"./fields/field[@name='{name}']")

for ref,mpn,code,fp in [
    ('U1','SN74LVC8T245PWR','C27643','Package_SO:TSSOP-24_4.4x7.8mm_P0.65mm'),
    ('U2','SN74LVC8T245PWR','C27643','Package_SO:TSSOP-24_4.4x7.8mm_P0.65mm'),
    ('U3','LM66100DCKR','C2869734','Package_TO_SOT_SMD:SOT-363_SC-70-6'),
    ('U4','TPS2553DBVR','C55266','Package_TO_SOT_SMD:SOT-23-6'),
    ('U5','TLV810EA29DBZR','C2864432','Package_TO_SOT_SMD:SOT-23'),
    ('D1','1N4148W','C81598','Diode_SMD:D_SOD-123'),
    ('F1','1206L100/30NR','C7542958','Carrier:LUTE_1206L_3.8x1.8mm_LandPattern')]:
    assert field(ref,'MPN') == mpn, ref
    assert field(ref,'LCSC') == code, ref
    assert components[ref].findtext('footprint') == fp, ref
for ref,value in [('R27','10k'),('R29','10k'),('R30','27k'),('R32','10k'),('R33','10k')]:
    assert components[ref].findtext('value') == value, ref
assert field('R30','MPN') == '0603WAF2702T5E' # 1% part; not a generic 27k
r = float(components['R30'].findtext('value').removesuffix('k'))
minimum = 25230/(r*1.01)**1.016/1000
nominal = 23950/r**.977/1000
maximum = 22980/(r*.99)**.94/1000
assert .8 < minimum < nominal < maximum < 1.5
assert .5 < .69 # provisional continuous-load target vs PTC hold at 60 C
print(f'PASS: selected A2 parts/values; U4 calculated static current limit {minimum:.4f}–{maximum:.4f} A (nominal {nominal:.4f} A)')
print('ASSUMPTIONS: 0.5 A continuous, <0.8 A bursts, <=60 C ambient; verify on prototype.')
print('Does not bound short-circuit peaks, capacitor discharge, regulator dropout or temperatures.')
