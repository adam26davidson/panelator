#!/usr/bin/env bash
# Refill/check/export the native board; preserves placement and routing.
set -euo pipefail
hardware_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
project_dir="$hardware_dir/kicad/carrier"
kicad-cli pcb drc "$project_dir/carrier.kicad_pcb" --refill-zones --save-board --all-track-errors --severity-all --format json --schematic-parity --exit-code-violations -o "$project_dir/review/placement-drc.json"
python3 "$hardware_dir/tools/check_placement.py"
kicad-cli pcb export pdf "$project_dir/carrier.kicad_pcb" --mode-single --scale 1 --black-and-white --exclude-value --layers F.Cu,F.Fab,F.SilkS,Edge.Cuts,Dwgs.User -o "$project_dir/review/placement-fit-check.pdf"
kicad-cli pcb export svg "$project_dir/carrier.kicad_pcb" --mode-single --page-size-mode 2 --exclude-drawing-sheet --layers F.Cu,F.Fab,F.SilkS,Edge.Cuts,Dwgs.User -o "$project_dir/review/placement-preview.svg"
kicad-cli pcb export svg "$project_dir/carrier.kicad_pcb" --mode-single --page-size-mode 2 --exclude-drawing-sheet --layers F.Cu,F.SilkS,Edge.Cuts -o "$project_dir/review/routed-top.svg"
kicad-cli pcb export svg "$project_dir/carrier.kicad_pcb" --mode-single --page-size-mode 2 --exclude-drawing-sheet --layers B.Cu,B.SilkS,Edge.Cuts -o "$project_dir/review/routed-bottom.svg"
