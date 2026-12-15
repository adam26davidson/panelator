# panelator

An open-source, fully configurable LED dashboard. A HUB75 LED panel driven by an
ESP32-S3 renders everything on the board. A companion web app lets you build
screens from widgets with drag and drop, preview them in a realistic simulator,
and control the board live. Write your own widgets as WebAssembly modules and
share them on the marketplace.

Status: requirements settled. First milestone is the scheduler of spec 001
(`specs/001-scheduler-core/`), which then builds everything else; the widget
runtime spike (product spec, section 12) is the first product milestone.

## Documents

- [docs/product-spec.md](docs/product-spec.md): what panelator is and how it is built.
- [docs/process-spec.md](docs/process-spec.md): how this repo is developed, mostly by AI agents, and where the human is.
- [docs/design-tree.md](docs/design-tree.md): every requirements question, the alternatives, and why each decision won. Read before re-opening a decision.
- [docs/widget-abi.md](docs/widget-abi.md): the widget ABI, what a WebAssembly widget exports and imports.
- [backend/README.md](backend/README.md): the backend workspace, its checks and the relay stub.
- `docs/decisions/`: architecture decision records.
- `specs/`: one spec per feature.
- `dev-logs/`: dated measured findings.

## Layout

```
firmware/            ESP-IDF firmware for the ESP32-S3
backend/             Rust backend (axum, Postgres), self-hostable
web/                 React web app (Feature-Sliced Design)
sdk/rust/            Widget SDK (primary)
sdk/assemblyscript/  Widget SDK (secondary)
widgets/             Built-in widgets, written against the SDK
schemas/             JSON Schema generated from Rust types
hardware/            Carrier board design (CERN-OHL-S v2)
```

## Running the web app

Start it with `pnpm -F @panelator/web dev`; `web/README.md` lists its checks.

## Licence

Software: Apache-2.0 (see [LICENSE](LICENSE)). Everything under `hardware/`:
CERN-OHL-S v2 (see [hardware/LICENSE](hardware/LICENSE) and
[hardware/README.md](hardware/README.md)).

## Predecessor

Panelator grows out of char-matrix-dashboard, a desktop dashboard that
streamed 1-bit frames to the same panel over UDP. Its repository,
`adam26davidson/char-matrix-dashboard`, is private.

The carrier design that began there now lives in `hardware/`. See the
[rig wiring and prototype status](hardware/status.yaml) and [tracking guide](hardware/tracking.md)
before drawing conclusions from a hardware-in-the-loop run.

char-matrix-dashboard is frozen: the repository is archived and read-only,
and its README points here. Issues and pull requests belong in panelator.
