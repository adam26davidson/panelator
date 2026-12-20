# panelator-widget

The Rust SDK for panelator widgets, on [widget ABI 0.2](../../../docs/widget-abi.md). `no_std`,
no allocator, no dependencies. A widget crate built on it contains no `unsafe` and no `extern`
block: the SDK holds the imports and `widget!` emits the exports and the panic handler.

A complete widget (a crate of type `cdylib`, built for `wasm32-unknown-unknown`):

```rust
#![cfg_attr(target_arch = "wasm32", no_std)]
#![forbid(unsafe_code)]

use panelator_widget::{Color, Font, Widget, draw, layer, time};

struct Hello {
    ticks: u64,
}

impl Widget for Hello {
    const UPDATE_HZ: u8 = 1;
    const SIZE: (u16, u16) = (64, 16);

    fn init() -> Self {
        Hello { ticks: 0 }
    }

    fn update(&mut self, tick: u64) {
        self.ticks = tick;
        let (w, _) = layer::size();
        draw::fill(Color::BLACK);
        let now = time::local(time::now(), time::utc_offset());
        let s = [b'0' + now.second / 10, b'0' + now.second % 10];
        let s = core::str::from_utf8(&s).unwrap_or("");
        let x = w - draw::text(Font::Spleen8x16, 0, 0, s, Color::WHITE);
        draw::pixel(x, 0, Color::WHITE);
    }
}

panelator_widget::widget!(Hello);
```

**ABI versions.** A widget states 0.1 unless it sets `const ABI: Abi = Abi::V0_2;` in its `Widget`
impl. Version 0.2 adds `Font::Unifont` and `Font::Unscii8`, `layer::set_content_size(w, h)`,
`layer::scroll(vx, vy)` and `layer::fade(level, ticks)`; each needs `Abi::V0_2`, and a host serves a
module the version it states. The host scrolls and fades the layer's content in every frame with no
widget call, so a line wider than its layer scrolls with no further call:

```rust
const ABI: Abi = Abi::V0_2;
// in init(), the layer is 128 by 16:
layer::set_content_size(256, 16).ok(); // a content twice as wide, cleared, scroll 0
draw::text(Font::Unifont, 0, 0, "A line wider than the layer, ", Color::WHITE);
layer::scroll(-30, 0); // 30 pixels a second to the left; it wraps at the content's edge
layer::fade(0, 90); // and fades out over 1.5 s
```

Config is read as bytes and looked up by key: `config::read(&mut buf)` fills `buf`, then
`config::str(&buf[..n], "text", &mut out)`, `config::i64(doc, key)` and `config::bool(doc, key)`, `config::ints(doc, key, &mut out)` (an array of integers) and
`config::pairs(doc, key, &mut out)` (an array of integer pairs).
Images are blitted by name (`image::blit`); the module never holds the bytes.

`SIZE` is the declared size; a placement's layer may have any size the widget's manifest allows,
so read it with `layer::size()` and draw for it. A widget's manifest (`manifest.json` beside the
crate, in the format of `schemas/product/widget-manifest.schema.json`) repeats `UPDATE_HZ` and
`SIZE` (as its default size), lists the sizes a placement may have and holds the JSON Schema of
the config; `panelator-test-host manifest <manifest.json> <module.wasm>` checks that the two agree
(`docs/widget-abi.md`, "The manifest"; `widgets/clock/` is a complete example). The host does not
check the config against the schema, so a member that is missing or of another type takes its
default and never makes the widget trap.

The pure parts (config readers, `time::local`) have unit tests that run on the build machine's own
target; `sdk/rust/check.sh` runs them with the rest.
