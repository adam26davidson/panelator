# panelator-widget

The Rust SDK for panelator widgets, on [widget ABI 0.3](../../../docs/widget-abi.md). On wasm32,
`no_std`, no allocator, no dependencies. Native storage and logging stand-ins use thread-local
memory backed by `std` for tests. A widget crate built on it contains no `unsafe` and no `extern`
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

**ABI versions.** A widget states 0.1 unless it chooses `Abi::V0_2` or `Abi::V0_3` in its
`Widget::ABI` constant. Version 0.2 adds `Font::Unifont` and `Font::Unscii8`, `layer::set_content_size(w, h)`,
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

**Storage and the log (0.3).** With `const ABI: Abi = Abi::V0_3;` a widget has a small key-value
store of its own and a log. The store is capped (a key is 1 to 32 bytes of printable ASCII without the space, a
value 0 to 1024 bytes, at most 64 entries and 4096 bytes), is still there after the board
restarts and is removed with the placement. `store::get(key, &mut buf)` returns the value's whole
length, `store::set(key, value)` and `store::delete(key)` return `Result<_, StoreError>`.
`log::info(text)` (also `debug`, `warn`, `error`, or `log::write(level, text)`) writes one line of
at most 256 bytes (longer text is cut between two characters); a placement may write 16 lines at
once and one more each second, and a line over that returns `LogError::Dropped`. On the build
machine's target both are in-memory stand-ins, so a widget's logic can be unit tested.

```rust
use panelator_widget::{Abi, log, store};

const ABI: Abi = Abi::V0_3;
// in init(): a counter kept across restarts
let mut raw = [0u8; 4];
let n = match store::get("boots", &mut raw) {
    Ok(4) => u32::from_le_bytes(raw),
    _ => 0,
};
store::set("boots", &n.wrapping_add(1).to_le_bytes()).ok();
log::info("started").ok();
```

Config is read as bytes and looked up by key: `config::read(&mut buf)` fills `buf`, then
`config::str(&buf[..n], "text", &mut out)`, `config::i64(doc, key)` and `config::bool(doc, key)`, `config::ints(doc, key, &mut out)` (an array of integers) and
`config::pairs(doc, key, &mut out)` (an array of integer pairs) and
`config::object(doc, key)` (the bytes of a member that is an object, a document the other readers take).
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
