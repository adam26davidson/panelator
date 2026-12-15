#!/usr/bin/env python3
"""Create a checked A2 quotation package; assembler alignment remains required."""
import csv
import hashlib
import json
import math
from pathlib import Path
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile

import pcbnew as pcb

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT / 'kicad/carrier'
OUT = PROJECT / 'manufacturing'


def run(*args):
    subprocess.run([str(a) for a in args], check=True)


def write_csv(path, header, rows):
    with path.open('w', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(header)
        writer.writerows(rows)


def main():
    # Run against native files; never regenerate placement or the schematic.
    run('bash', ROOT / 'tools/review_schematic.sh')
    run('bash', ROOT / 'tools/review_placement.sh')
    run('python3', ROOT / 'tools/check_connector_footprints.py')
    board_path = PROJECT / 'carrier.kicad_pcb'
    board = pcb.LoadBoard(str(board_path))
    components = ET.parse(PROJECT / 'review/carrier.xml').findall('./components/comp')
    footprints = {f.GetReference(): f for f in board.GetFootprints()}
    refs = {c.get('ref') for c in components}
    assert len(refs) == len(components) == 52
    assembly_refs = {r for r, f in footprints.items()
                     if not f.GetAttributes() & pcb.FP_EXCLUDE_FROM_BOM}
    assert refs == assembly_refs, (refs ^ assembly_refs)
    groups, placements, audit = {}, [], []
    # Local body centers from connector drawings. J4's Y is provisional:
    # the archived drawing does not fully dimension body-to-land registration.
    centers = {'J1': (0, 25.4), 'J2': (0, 25.4),
               'J3': (8.89, -1.27), 'J4': (5.94, 2.15)}
    for c in sorted(components, key=lambda c: c.get('ref')):
        ref = c.get('ref')
        fields = {f.get('name'): f.text or '' for f in c.findall('fields/field')}
        code, mpn = fields.get('LCSC', ''), fields.get('MPN', '')
        assert code.startswith('C') and code[1:].isdigit() and mpn, ref
        f = footprints[ref]
        assert f.GetLayer() == pcb.F_Cu, ref
        assert not f.GetAttributes() & (pcb.FP_DNP | pcb.FP_EXCLUDE_FROM_POS_FILES), ref
        groups.setdefault((mpn, c.findtext('footprint'), code), []).append(ref)
        origin = f.GetPosition()
        x, y = pcb.ToMM(origin.x), pcb.ToMM(origin.y)
        rotation = f.GetOrientationDegrees()
        dx, dy = centers.get(ref, (0, 0))
        theta = math.radians(rotation)
        cx = x + dx * math.cos(theta) + dy * math.sin(theta)
        cy = y - dx * math.sin(theta) + dy * math.cos(theta)
        # Absolute KiCad origin, positive Y upwards, matching native .pos export.
        placements.append([ref, f'{cx:.4f}', f'{-cy:.4f}', 'Top', f'{rotation % 360:.4f}'])
        pin1 = [p for p in f.Pads() if p.GetNumber() == '1']
        assert len(pin1) == 1, ref
        p = pin1[0].GetPosition()
        audit.append([ref, f'{x:.4f}', f'{-y:.4f}', f'{pcb.ToMM(p.x):.4f}',
                      f'{-pcb.ToMM(p.y):.4f}',
                      'PROVISIONAL body center; assembler must verify' if ref == 'J4'
                      else 'Connector body center' if ref in centers else 'Native footprint center'])
    assert len(placements) == 52 and len(groups) == 16
    OUT.mkdir(exist_ok=True)
    (OUT / 'ASSEMBLY-NOTES.md').write_bytes((ROOT / 'assembly-notes.md').read_bytes())
    # Export into a clean temporary folder, so stale layers cannot enter the ZIP.
    with tempfile.TemporaryDirectory(prefix='carrier-fab-') as temp:
        gerbers = Path(temp)
        run('kicad-cli', 'pcb', 'export', 'gerbers', board_path, '-o', str(gerbers) + '/',
            '--layers', 'F.Cu,B.Cu,F.Paste,B.Paste,F.Mask,B.Mask,F.SilkS,B.SilkS,Edge.Cuts',
            '--subtract-soldermask')
        run('kicad-cli', 'pcb', 'export', 'drill', board_path, '-o', str(gerbers) + '/',
            '--format', 'excellon', '--drill-origin', 'absolute', '--excellon-units', 'mm',
            '--excellon-separate-th', '--generate-report',
            '--report-path', OUT / 'drill-report.txt')
        files = sorted(gerbers.iterdir())
        assert len(list(gerbers.glob('*.drl'))) == 2
        assert all(f.stat().st_size for f in files)
        with zipfile.ZipFile(OUT / 'carrier-A2-gerbers.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
            for f in files:
                archive.write(f, f.name)
    write_csv(OUT / 'carrier-A2-bom.csv', ['Comment', 'Designator', 'Footprint', 'LCSC Part #'],
              [[mpn, ','.join(rs), fp, code] for (mpn, fp, code), rs in groups.items()])
    write_csv(OUT / 'carrier-A2-cpl-DRAFT.csv', ['Designator', 'Mid X', 'Mid Y', 'Layer', 'Rotation'], placements)
    write_csv(OUT / 'placement-audit.csv', ['Designator', 'Origin X', 'Origin Y', 'Pad 1 X', 'Pad 1 Y', 'Center basis'], audit)
    run('kicad-cli', 'pcb', 'export', 'pos', board_path, '--format', 'csv', '--units', 'mm',
        '--exclude-dnp', '-o', OUT / 'native-positions-reference.csv')
    run('kicad-cli', 'pcb', 'export', 'pdf', board_path, '--mode-single', '--layers',
        'F.Fab,Edge.Cuts', '--black-and-white', '-o', OUT / 'assembly-top.pdf')
    manifest = {'status': 'QUOTATION DRAFT: J4 center and all assembler rotations require review',
                'components': 52, 'bom_lines': 16, 'sources': {}, 'outputs': {}}
    for name in ['carrier.kicad_pcb', 'carrier.kicad_sch', 'carrier.kicad_pro']:
        manifest['sources'][name] = hashlib.sha256((PROJECT / name).read_bytes()).hexdigest()
    for f in sorted(OUT.iterdir()):
        if f.is_file() and f.name != 'manifest.json':
            manifest['outputs'][f.name] = hashlib.sha256(f.read_bytes()).hexdigest()
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(f'PASS: 52 assembly references, 16 BOM lines; quote draft exported to {OUT}')


if __name__ == '__main__':
    main()
