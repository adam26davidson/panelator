#!/usr/bin/env python3
"""Rebuild the A2 quote in isolation and compare it with the recovered package."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

CARRIER = Path(__file__).resolve().parents[1]
BOARD = Path('firmware/components/board/boards/devkit_carrier_a1.h')
PACKAGE = Path('kicad/carrier/manufacturing')


def fabrication(archive):
    # Compare every plot and drill command. KiCad stamps versions and dates.
    metadata = (b'%TF.GenerationSoftware,', b'%TF.CreationDate,', b'G04 Created by KiCad ',
                b'; DRILL file KiCad ', b'; #@! TF.CreationDate,', b'; #@! TF.GenerationSoftware,')
    with zipfile.ZipFile(archive) as z:
        files = [info for info in z.infolist() if not info.filename.endswith('.gbrjob')]
        if len(files) != 11 or len({f.filename for f in files}) != 11:
            raise SystemExit('Expected nine Gerbers and two drills')
        return {f.filename: [line for line in z.read(f).splitlines() if not line.startswith(metadata)]
                for f in files}


def main():
    if not __debug__:
        raise SystemExit('Python assertions must be enabled')
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        copy = root / 'hardware/carrier'
        shutil.copytree(CARRIER, copy, ignore=shutil.ignore_patterns('manufacturing', 'review', '*-backups'))
        (root / BOARD).parent.mkdir(parents=True)
        shutil.copyfile(CARRIER.parents[1] / BOARD, root / BOARD)
        subprocess.run([sys.executable, copy / 'tools/export_manufacturing.py'], check=True, cwd=root)
        for name in ('carrier-A2-bom.csv', 'carrier-A2-cpl-DRAFT.csv', 'placement-audit.csv', 'ASSEMBLY-NOTES.md'):
            if (copy / PACKAGE / name).read_bytes() != (CARRIER / PACKAGE / name).read_bytes():
                raise SystemExit(f'Package mismatch: {name}')
        archive = PACKAGE / 'carrier-A2-gerbers.zip'
        if fabrication(copy / archive) != fabrication(CARRIER / archive):
            raise SystemExit('Gerber or drill mismatch: review before replacing the package')
        print('PASS: A2 BOM, CPL, placement audit, notes, nine plots and both drills reproduced')


if __name__ == '__main__':
    main()
