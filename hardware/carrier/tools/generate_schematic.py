#!/usr/bin/env python3
"""Generate the review-only carrier schematic with KiCad's installed symbols.

Run explicitly; regeneration replaces carrier.kicad_sch, so preserve GUI edits first.
No third-party Python dependencies. Deterministic UUIDs keep diffs reviewable.
"""
import copy
import json
import math
from pathlib import Path
import re
import uuid

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'kicad/carrier'
LIB = Path('/usr/share/kicad/symbols')
PARTS = {ref: part for part in json.loads((ROOT / 'parts.json').read_text())
         for ref in part['references']}
NS = uuid.UUID('e2bfaf57-2828-47f5-bcd3-bfeb40936b83')
def uid(name): return str(uuid.uuid5(NS, name))
def q(s): return json.dumps(str(s), ensure_ascii=False)
def unq(s): return json.loads(s) if s.startswith('"') else s
def parse(s):
    tokens = iter(re.findall(r'"(?:\\.|[^"\\])*"|[()]|[^\s()]+', s))
    def walk():
        out = []
        for t in tokens:
            if t == ')': return out
            out.append(walk() if t == '(' else t)
        return out
    return walk()[0]
def dump(n): return '(' + ' '.join(dump(x) if isinstance(x,list) else x for x in n) + ')'
def children(n, key): return [x for x in n if isinstance(x,list) and x[0] == key]
def child(n, key): return children(n,key)[0]
def effect(size=1.0, extra=''): return f'(effects (font (size {size} {size})) {extra})'
def extract(lib, name):
    root = parse((LIB/f'{lib}.kicad_sym').read_text())
    return copy.deepcopy(next(s for s in children(root,'symbol') if unq(s[1]) == name))

definitions = {}
def register(lib,name,alias=None):
    n=extract(lib,name)
    key=f'{lib}:{name}' if alias is None else f'Carrier:{alias}'
    n[1]=q(key)
    if alias:
        for sub in children(n,'symbol'): sub[1]=q(unq(sub[1]).replace(name,alias))
        for p in children(n,'property'):
            if unq(p[1])=='Value': p[2]=q(alias)
            if unq(p[1])=='Datasheet': p[2]=q('https://www.ti.com/lit/ds/symlink/tlv803e.pdf')
        # A0..A7 / Y0..Y7 are the stock symbol's zero-based channel names.
        # Match the manufacturer's one-based channel names without changing pins.
        for sub in children(n,'symbol'):
            for pin in children(sub,'pin'):
                name_node=child(pin,'name'); name_text=unq(name_node[1])
                # Retain true input / tri-state-output electrical types.
                if re.fullmatch('[AY][0-7]',name_text):
                    name_node[1]=q(name_text[0]+str(int(name_text[1])+1))
    definitions[key]=n
    return key

socket=register('Connector_Generic','Conn_01x21')
hub=register('Connector_Generic','Conn_02x08_Odd_Even')
power=register('Connector_Generic','Conn_01x04')
buffer=register('Logic_LevelTranslator','SN74LVC8T245')
supervisor=register('Power_Supervisor','TCM810','TLV810EA29DBZ')
ideal=register('Power_Management','LM66100DCK')
res=register('Device','R'); cap=register('Device','C'); diode=register('Device','D')
fuse=register('Device','Fuse')
flag=register('power','PWR_FLAG')
# TPS2553 DBV pinout: TI SLVS841F section 6. No suitable installed symbol.
switch='Carrier:TPS2553DBV'
pins=[]
for num,name,kind,x,y,angle in [
    (1,'IN','power_in',-10.16,5.08,0), (3,'EN','input',-10.16,0,0),
    (2,'GND','power_in',0,-10.16,90), (6,'OUT','power_out',10.16,5.08,180),
    (5,'ILIM','passive',10.16,0,180), (4,'~{FAULT}','open_collector',10.16,-5.08,180)]:
    pins.append(f'(pin {kind} line (at {x} {y} {angle}) (length 2.54) (name {q(name)} {effect()}) (number {q(num)} {effect()}))')
definitions[switch]=parse(f'''(symbol "{switch}" (pin_names (offset 0.5)) (in_bom yes) (on_board yes)
    (property "Reference" "U" (at 0 12.7 0) {effect()})
    (property "Value" "TPS2553DBV" (at 0 10.16 0) {effect()})
    (property "Datasheet" "https://www.ti.com/lit/ds/symlink/tps2553.pdf" (at 0 0 0) {effect(extra="(hide yes)")})
    (symbol "TPS2553DBV_0_1" (rectangle (start -7.62 7.62) (end 7.62 -7.62) (stroke (width 0.254) (type default)) (fill (type background))))
    (symbol "TPS2553DBV_1_1" {' '.join(pins)}))''')
items=[]; connections={}; seq=0
def add(s): items.append(s)
def note(x,y,text,size=1.27):
    add(f'(text {q(text)} (at {x} {y} 0) {effect(size,"(justify left)")} (uuid {uid(text)}))')
def wire(x,y,ex,ey):
    global seq
    seq+=1
    add(f'(wire (pts (xy {x} {y}) (xy {ex} {ey})) (stroke (width 0) (type default)) (uuid {uid("wire"+str(seq))}))')
def label(x,y,name,justify='left bottom'):
    global seq
    seq+=1
    add(f'(label {q(name)} (at {x} {y} 0) {effect(0.9,f"(justify {justify})")} (uuid {uid("label"+str(seq))}))')
def place(key,ref,value,x,y,nets,footprint='',angle=0,props=None,wired=()):
    props = dict(props or {})
    if ref in PARTS:
        part = PARTS[ref]
        value = part['Value']
        props.update({k: part[k] for k in ('MPN', 'LCSC', 'Manufacturer', 'PartClass', 'PCBA', 'Source', 'Checked')})
    n=definitions[key]; pins=[]
    for sub in children(n,'symbol'): pins+=children(sub,'pin')
    a=math.radians(angle)
    def world(px,py):
        return round(x+px*math.cos(a)-py*math.sin(a),4),round(y-px*math.sin(a)-py*math.cos(a),4)
    fields=[]
    for pname,pvalue in [('Reference',ref),('Value',value),('Footprint',footprint),*(props or {}).items()]:
        visible=pname in ('Reference','Value')
        py=y-5.08 if pname=='Reference' else y-2.54
        # Place connector and IC references above the complete symbol body.
        if visible and ref[0] in 'JU':
            top=min(world(float(child(p,'at')[1]),float(child(p,'at')[2]))[1] for p in pins)
            py=top-(5.08 if pname=='Reference' else 2.54)
        fields.append(f'(property {q(pname)} {q(pvalue)} (at {x} {py} {angle % 180}) {effect(1.0,"" if visible else "(hide yes)")})')
    add(f'''(symbol (lib_id {q(key)}) (at {x} {y} {angle}) (unit 1)
      (in_bom {'no' if ref.startswith('#') else 'yes'}) (on_board yes) (dnp no)
      (uuid {uid(ref)}) {' '.join(fields)}
      (instances (project "carrier" (path "/{uid('root')}" (reference {q(ref)}) (unit 1)))))''')
    connections[ref]={}
    coordinates={}
    drawn_pins={}
    for pin in pins:
        number=unq(child(pin,'number')[1]); at=child(pin,'at')
        px,py=world(float(at[1]),float(at[2]))
        coordinates[number]=(px,py)
        net=nets.get(number)
        if (px,py) in drawn_pins:
            assert drawn_pins[px,py] == net, f'{ref}: stacked pins on different nets'
            if net is not None: connections[ref][number]=net
            continue
        drawn_pins[px,py]=net
        if net is None:
            add(f'(no_connect (at {px} {py}) (uuid {uid(ref+number+"NC")}))')
        elif number in wired:
            connections[ref][number]=net
        else:
            # Extend outward along each pin's orientation, keeping labels off bodies.
            direction=math.radians(float(at[3])+angle)
            ex=round(px-7.62*math.cos(direction),4); ey=round(py+7.62*math.sin(direction),4)
            wire(px,py,ex,ey)
            label(ex,ey,net,'right bottom' if ref in ('U1','U2') and number=='1' else 'left bottom')
            connections[ref][number]=net
    return coordinates

def join(a,b):
    wire(*a,*b)
def junction(x,y):
    add(f'(junction (at {x} {y}) (diameter 0) (color 0 0 0 0) (uuid {uid(str((x,y)))}))')

note(15,15,'HUB75 carrier — Rev A2 / SCHEMATIC REVIEW ONLY',2.0)
note(15,23,'All component bodies on top. Panel powered directly by split harness. No PCB layout or production BOM yet.')
note(15,32,'DEV BOARD: top view, antenna up / USB down; two 21-pin sockets; 25.4 mm row spacing provisional.')
left={'1':'GND','2':'DEV_3V3','21':'DEV_3V3','18':'MCU_OE','19':'MCU_LAT','20':'MCU_CLK'}
right={'1':'GND','21':'DEV_5V'}
mapping=[('R1',42,'J2',6,1),('G1',41,'J2',7,2),('B1',40,'J2',8,3),
 ('R2',2,'J2',3,5),('G2',1,'J2',2,6),('B2',39,'J2',9,7),
 ('A',45,'J2',15,9),('B',48,'J2',16,10),('C',47,'J2',17,11),
 ('D',21,'J2',18,12),('E',14,'J2',19,8),('CLK',12,'J1',20,13),
 ('LAT',11,'J1',19,14),('OE',10,'J1',18,15)]
for signal,gpio,ref,pin,hpin in mapping:
    (left if ref=='J1' else right)[str(pin)]='MCU_'+signal
place(socket,'J1','DEV LEFT / 21 pins',50.8,76.2,left,
    'Carrier:HongCheng_HC-PM254-8.5H-1x21PZ_1x21_P2.54mm_Vertical',
    props={'MPN':'HC-PM254-8.5H-1x21PZ','Manufacturer':'Hong Cheng','LCSC':'C41376160','Review':'Economic/Standard per user listing; physical engagement pending'})
place(socket,'J2','DEV RIGHT / 21 pins',114.3,76.2,right,
    'Carrier:HongCheng_HC-PM254-8.5H-1x21PZ_1x21_P2.54mm_Vertical',
    props={'MPN':'HC-PM254-8.5H-1x21PZ','Manufacturer':'Hong Cheng','LCSC':'C41376160','Review':'Economic/Standard per user listing; physical engagement pending'})
note(15,115,'Unused dev-board pins are intentionally unconnected. DEV_3V3 is supplied by the plugged-in board.')

hubnets={'4':'GND','16':'GND'}
for signal,gpio,ref,pin,hpin in mapping: hubnets[str(hpin)]='PANEL_'+signal
place(hub,'J3','HUB75 PANEL OUT',340.36,76.2,hubnets,
    'Carrier:OnShore_302-S161_2x08_P2.54mm_Vertical',
    props={'MPN':'2.54-2*8P','Manufacturer':'BOOMELE(Boom Precision Elec)','LCSC':'C3406'})
note(289,112,'Keyed male 2x8, 2.54 mm; female-female ribbon.')
note(289,119,'C3406; keyed 2x8; solder process max 220 C / 10 s.')

note(15,132,'BLANKING — supervisor disables translators until DEV_3V3 is valid; panel OE defaults high',1.5)
place(supervisor,'U5','TLV810EA29DBZR',55.88,167.64,
    {'1':'GND','2':'BUFFERS_DISABLED','3':'DEV_3V3'},'Package_TO_SOT_SMD:SOT-23')
place(res,'R29','10k',137.16,147.32,{'1':'PANEL_OE','2':'OE_BIAS'},'Resistor_SMD:R_0603_1608Metric',angle=90)
place(diode,'D1','1N4148W',137.16,190.5,{'1':'OE_BIAS','2':'+5V_BUF'},'Diode_SMD:D_SOD-123')
place(res,'R32','10k',137.16,170.18,{'1':'DEV_3V3','2':'GND'},'Resistor_SMD:R_0603_1608Metric',angle=90)
for ref,x,net in [('C5',208.28,'DEV_3V3'),('C6',248.92,'DEV_3V3'),('C7',289.56,'DEV_3V3')]:
    place(cap,ref,'100n / 50V',x,157.48,{'1':net,'2':'GND'},'Capacitor_SMD:C_0603_1608Metric')
note(190,182,'C5/C6: U1/U2 VCCA; C7: U5. R32 discharges DEV_3V3.')
note(15,201,'U5: 2.93 V threshold, 200 ms typical release delay; no connection to ESP32 EN. See electrical review for ramp limits.')

note(15,210,'LEVEL SHIFTING — LVC8T245: A = DEV_3V3, B = +5V_BUF; fixed A -> B direction',1.5)
for k,signals in enumerate([mapping[:8],mapping[8:]]):
    nets={'1':'DEV_3V3','2':'DEV_3V3','22':'BUFFERS_DISABLED',
          '23':'+5V_BUF','24':'+5V_BUF','11':'GND','12':'GND','13':'GND'}
    for i in range(8):
        nets[str(3+i)]='MCU_'+signals[i][0] if i<len(signals) else 'UNUSED_A_LOW'
        if i<len(signals): nets[str(21-i)]='BUF_'+signals[i][0]
    place(buffer,f'U{k+1}','SN74LVC8T245PWR',60.96+k*96.52,254,nets,'Package_SO:TSSOP-24_4.4x7.8mm_P0.65mm')

for i,(signal,*_) in enumerate(mapping):
    col=i//7; row=i%7
    place(res,f'R{i+1}','33R',187.96+col*68.58,48.26+row*10.16,
          {'1':'BUF_'+signal,'2':'PANEL_'+signal},'Resistor_SMD:R_0603_1608Metric',angle=90)

# Bias while GPIOs are high impedance; GPIO45 strap loading remains untouched.
bias_signals=[row[0] for row in mapping if row[0] not in ('A','OE')]+['OE']
for i,signal in enumerate(bias_signals):
    col=i%3; row=i//3
    place(res,f'R{i+15}','10k',220.98+col*63.5,218.44+row*10.16,
          {'1':'MCU_'+signal,'2':'DEV_3V3' if signal=='OE' else 'GND'},
          'Resistor_SMD:R_0603_1608Metric',angle=90)

place(res,'R33','10k',421.64,254,{'1':'UNUSED_A_LOW','2':'GND'},'Resistor_SMD:R_0603_1608Metric',angle=90)

note(169,120,'R1-R14: 33 ohm starting values; tune with actual cable.')
note(15,296,'R27 blanks GPIO10 high-Z reset. U5 disables all channels on 3V3 undervoltage; D1/R29 bias panel OE high when outputs float.')

note(15,307,'POWER — external power and USB are mutually exclusive; connect/disconnect all cables with panel supply OFF',1.5)
j4=place(power,'J4','BX-VH3.96-4PLT',30.48,345.44,
    {'1':'HARNESS_5V','2':'HARNESS_5V','3':'GND','4':'GND'},
    'Carrier:Bossie_BX-VH3.96-4PLT_1x04_P3.96mm_Vertical_SMD',angle=180,
    props={'MPN':'BX-VH3.96-4PLT','Manufacturer':'Bossie','LCSC':'C18077853','Review':'Pin polarity provisional; verify cable'},wired=('1','2','3','4'))
f1=place(fuse,'F1','1A hold PTC',83.82,330.2,{'1':'HARNESS_5V','2':'FUSED_5V'},
    'Carrier:LUTE_1206L_3.8x1.8mm_LandPattern',angle=90,wired=('1','2'))
u4=place(switch,'U4','TPS2553DBVR',129.54,335.28,
    {'1':'FUSED_5V','2':'GND','3':'FUSED_5V','4':'CURRENT_FAULT_N','5':'ILIM_SET','6':'+5V_BUF'},
    'Package_TO_SOT_SMD:SOT-23-6',wired=('1','6'))
u3=place(ideal,'U3','LM66100DCKR',213.36,332.74,
    {'1':'+5V_BUF','2':'GND','3':'DEV_5V','5':'PWR_PATH_OFF_N','6':'DEV_5V'},
    'Package_TO_SOT_SMD:SOT-363_SC-70-6',wired=('1','3','6'))
for pin in ('1','2'): join(j4[pin],(55.88,j4[pin][1]))
join((55.88,j4['1'][1]),(55.88,330.2));junction(55.88,j4['2'][1])
join((55.88,330.2),f1['1']); label(55.88,330.2,'HARNESS_5V')
join(f1['2'],u4['1']);label(93.98,330.2,'FUSED_5V')
join(u4['6'],u3['1']);label(170.18,330.2,'+5V_BUF')
join(u3['6'],(271.78,330.2));label(271.78,330.2,'DEV_5V')
join(u3['3'],(200.66,u3['3'][1]));join((200.66,u3['3'][1]),(200.66,360.68))
join((200.66,360.68),(271.78,360.68));join((271.78,360.68),(271.78,330.2));junction(271.78,330.2)
for pin in ('3','4'): join(j4[pin],(48.26,j4[pin][1]))
join((48.26,j4['3'][1]),(48.26,j4['4'][1]));label(48.26,j4['4'][1],'GND')
c4=place(cap,'C4','1u / 50V',251.46,345.44,{'1':'DEV_5V','2':'GND'},
    'Capacitor_SMD:C_0603_1608Metric',wired=('1',))
join(c4['1'],(251.46,330.2));junction(251.46,330.2)
for ref,x,net,fp in [('C1',320.04,'+5V_BUF','0805_2012'),('C2',360.68,'+5V_BUF','0603_1608'),
                      ('C3',401.32,'+5V_BUF','0603_1608'),('C8',441.96,'FUSED_5V','0603_1608')]:
    place(cap,ref,'10u / 25V' if ref=='C1' else '100n / 50V',x,340.36,{'1':net,'2':'GND'},f'Capacitor_SMD:C_{fp}Metric')
for ref,val,x,y,n1,n2 in [('R28','100k',320.04,368.3,'DEV_5V','PWR_PATH_OFF_N'),
                         ('R30','27k',129.54,368.3,'ILIM_SET','GND'),
                         ('R31','100k',401.32,368.3,'FUSED_5V','CURRENT_FAULT_N')]:
    place(res,ref,val,x,y,{'1':n1,'2':n2},'Resistor_SMD:R_0603_1608Metric',angle=90)
for i,net in enumerate(['FUSED_5V','GND','DEV_3V3']):
    place(flag,f'#FLG0{i+1}','PWR_FLAG',477.52+i*33.02,340.36,{'1':net})
note(15,386,'F1: 1 A hold at 25 C; U4: 27k / 1% gives calculated 0.877-1.05 A static current limit. Verify load, inrush and fault transients.')
note(15,394,'USB programming: unplug J4, panel supply off, ONE USB port. Unplug USB before reconnecting J4. U3 is NOT USB-host isolation.')
note(15,402,'Review draft only: verify J4 polarity/mating, supply ramps, temperature, regulator headroom and cable signal integrity before manufacture.',1.1)

root=f'''(kicad_sch (version 20250114) (generator "eeschema") (uuid {uid('root')})
 (paper "A2") (title_block (title "ESP32-S3 HUB75 carrier — review draft") (date "2026-09-21") (rev "A2-DRAFT"))
 (lib_symbols {' '.join(dump(n) for n in definitions.values())})
 {' '.join(items)}
 (sheet_instances (path "/" (page "1"))))'''
OUT.mkdir(parents=True,exist_ok=True)
(OUT/'carrier.kicad_sch').write_text(root+'\n')
if not (OUT/'carrier.kicad_pro').exists():
    (OUT/'carrier.kicad_pro').write_text(json.dumps({'meta':{'filename':'carrier.kicad_pro','version':1}},indent=2)+'\n')
# Local symbols are kept resolvable for GUI editing.
customs=[]
for key in (switch,supervisor):
    custom=copy.deepcopy(definitions[key]);custom[1]=q(key.split(':')[1]);customs.append(dump(custom))
(OUT/'Carrier.kicad_sym').write_text('(kicad_symbol_lib (version 20241209) (generator "kicad_symbol_editor") '+' '.join(customs)+')\n')
(OUT/'sym-lib-table').write_text('(sym_lib_table (version 7) (lib (name "Carrier") (type "KiCad") (uri "${KIPRJMOD}/Carrier.kicad_sym") (options "") (descr "Carrier project symbols")))\n')
print(f'Generated {OUT / "carrier.kicad_sch"}')
