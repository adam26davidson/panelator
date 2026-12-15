#!/usr/bin/env python3
"""Attach generic KiCad connector models without altering PCB geometry or nets.

These are visual substitutes, not exact vendor models. See hardware/3d-models.md.
Safe to rerun: replaces model entries only on the three named connector footprints.
"""
from pathlib import Path
import pcbnew as pcb
P=Path(__file__).resolve().parents[1]/'kicad/carrier'
MODELS={
 'HongCheng_HC-PM254-8.5H-1x21PZ_1x21_P2.54mm_Vertical':(
 'Connector_PinSocket_2.54mm.3dshapes/PinSocket_1x21_P2.54mm_Vertical.step',0),
 'OnShore_302-S161_2x08_P2.54mm_Vertical':(
 'Connector_IDC.3dshapes/IDC-Header_2x08_P2.54mm_Vertical.step',-90),
}
def attach(fp):
 fid=fp.GetFPID();name=str(fid.GetLibItemName())
 if name not in MODELS:return
 path,rotation=MODELS[name]
 assert (Path('/usr/share/kicad/3dmodels')/path).exists(),path
 fp.Models().clear()
 model=pcb.FP_3DMODEL();model.m_Filename='${KICAD10_3DMODEL_DIR}/'+path
 model.m_Rotation.z=rotation
 fp.Add3DModel(model)
for name in MODELS:
 fp=pcb.FootprintLoad(str(P/'Carrier.pretty'),name)
 fp.SetFPID(pcb.LIB_ID('Carrier',name));attach(fp)
 pcb.FootprintSave(str(P/'Carrier.pretty'),fp)
b=pcb.LoadBoard(str(P/'carrier.kicad_pcb'))
for fp in b.GetFootprints():attach(fp)
count=0;missing=[]
for fp in b.GetFootprints():
 if fp.GetReference().startswith('H'):continue
 models=fp.Models()
 if models.size():count+=1
 else:missing.append(fp.GetReference())
 for i in range(models.size()):
  path=models[i].m_Filename.replace('${KICAD10_3DMODEL_DIR}','/usr/share/kicad/3dmodels')
  assert Path(path).exists(),(fp.GetReference(),path)
pcb.SaveBoard(str(P/'carrier.kicad_pcb'),b)
print(f'{count}/52 circuit components have resolvable models. Missing: {sorted(missing)}. Dev board not modeled.')
