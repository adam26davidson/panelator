#!/usr/bin/env python3
"""Export a review BOM from the current KiCad netlist; not an order release."""
import csv
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
REVIEW = ROOT / 'kicad/carrier/review'
components = ET.parse(REVIEW / 'carrier.xml').getroot().findall('components/comp')
groups = {}
for comp in components:
    ref = comp.attrib['ref']
    fields = {f.attrib['name']: f.text or '' for f in comp.findall('fields/field')}
    code = fields.get('LCSC', '')
    if not code and not fields.get('Candidate LCSC'):
        raise ValueError(f'{ref}: missing selection or explicit candidate')
    if code and not fields.get('MPN'):
        raise ValueError(f'{ref}: missing manufacturer part number')
    key = (comp.findtext('value', ''), comp.findtext('footprint', ''),
           fields.get('Manufacturer', ''), fields.get('MPN', ''), code,
           fields.get('Candidate MPN', ''), fields.get('Candidate LCSC', ''))
    groups.setdefault(key, []).append(ref)

with (REVIEW / 'bom-review.csv').open('w', newline='') as stream:
    writer = csv.writer(stream)
    writer.writerow(['Designator', 'Quantity', 'Comment', 'Footprint',
                     'Manufacturer', 'MPN', 'LCSC Part #', 'Candidate MPN',
                     'Candidate LCSC', 'Status'])
    for key, refs in groups.items():
        status = 'DRAFT selection; not released' if key[4] else 'HOLD: candidate only; not selected'
        writer.writerow([','.join(refs), len(refs), *key, status])
print(f'Review BOM: {len(components)} components, {len(groups)} lines; not for ordering.')
