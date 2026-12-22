# Rust SDK, test host and checks

- `panelator-widget/`: the Rust SDK on [widget ABI 0.3](../../docs/widget-abi.md).
- `test-host/`: `panelator-test-host`, the reference host. It runs modules as a scene against the
  retained-layer model and writes or checks frames (`run`, `check`, `cost`, `inspect`), and checks a module
  against its manifest (`manifest`). The conformance
  suite it is tested with is `sdk/conformance/`.
- `build-widgets.sh`: builds the three spike widgets, the built-in clock and the four conformance modules `conf-text`, `conf-motion`, `conf-store` and `conf-log` (`widgets/`) to
  `target/widgets/*.wasm`, each at most 64 KiB.
- `check.sh`: the Rust checks of product spec 13: `cargo fmt --check`, clippy with
  `clippy::pedantic` as errors (host and SDK on the build machine's target; SDK and widgets on
  `wasm32-unknown-unknown`), `cargo deny check`, the widget build and `cargo nextest run`.
  A crate version yanked upstream is a warning in the `cargo deny check` step; `tools/check-yanked.sh`,
  run daily on `main` by `.github/workflows/yanked.yml`, is what fails for one (spec 220).

## A widget's manifest and size

A widget that is placed by users has a manifest, `manifest.json` beside its crate (the clock's is
`widgets/clock/manifest.json`), in the format of `schemas/product/widget-manifest.schema.json`:
its name, version and licence, the ABI version, the sizes a placement may have (`min`, `default`,
`max`, `resizable`), the update rate and the JSON Schema of its config (`docs/widget-abi.md`, "The
manifest"). The module's `UPDATE_HZ` and `SIZE` are the manifest's `update_hz` and default size;
the layer a placement gets may have any size the manifest allows, so the widget reads it with
`layer::size()` and draws for it. Check that a module and its manifest agree with

```
panelator-test-host manifest widgets/clock/manifest.json target/widgets/clock.wasm
```

which exits 1 naming each field that differs (`abi`, `update_hz`, `size.default` and `storage_bytes`, which must be 0 exactly when the module imports no store function and at most 4096). A config that does not fit the schema still reaches
the module: read each member with its default.

## A widget's budget

What a widget may spend on the board, a call's time budget, the time a frame has left and the
memory a layer costs, is published in [`sdk/widget-budget.md`](../widget-budget.md).

## A widget's memory

A widget's build sets a small stack, an initial memory and a maximum of at most 4 pages (256 KiB)
through the three link arguments of `.cargo/config.toml` (`-zstack-size`, `--initial-memory`,
`--max-memory`). A module without the maximum is refused by every host.
`panelator-test-host inspect <module>` shows a module's declared limits.

## Tools

The toolchain `rust-toolchain.toml` pins (rustup installs it, with the `wasm32-unknown-unknown`
target, on first use), `cargo-nextest` and `cargo-deny`, at the versions CI pins:

```
cargo install --locked --version 0.9.152 cargo-nextest
cargo install --locked --version 0.22.0 cargo-deny
```

## Running

```
sdk/rust/check.sh                      # everything CI runs for Rust
sdk/rust/build-widgets.sh              # just the modules
cargo nextest run -p panelator-test-host
```

To regenerate golden frames (only when a spec changes what a frame shows) see
`sdk/conformance/README.md`; CI never sets `PANELATOR_BLESS`.
