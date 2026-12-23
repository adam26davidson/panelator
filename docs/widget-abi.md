# Widget ABI

Version 0.3 (draft). This is the contract between a widget module and a host. A host (the
board's runtime, the browser engine, the Rust test host) and an SDK are written from this
document and tested against the conformance suite in `sdk/conformance/`. The shape and its
reasons are in [ADR 0017](decisions/0017-widget-abi-v0-shape.md),
[ADR 0018](decisions/0018-widget-abi-config-bytes-and-memory-ranges.md) and
[ADR 0021](decisions/0021-widget-abi-declared-memory-maximum.md); the product rules are in
[product spec](product-spec.md) sections 3.2, 3.3 and 3.4. Where this document and a host
differ, the document is right.

Words: **MUST** and **MAY** are used in their usual sense. A *tick* is one step of the 60 Hz
compositor, numbered from 0 for each scene. All arithmetic in the drawing and composition rules
is on integers; integer division rounds toward zero.

## Version

The ABI version is `major.minor`; this document is **0.3**. A change that makes a conforming
module or host stop conforming bumps the major (product spec 3.4); an addition bumps the minor.
A module states the version it was built for through the export `pn_abi_version` as
`(major << 16) | minor`; for 0.1 that is `0x00000001`, for 0.2 `0x00000002` and for 0.3 `0x00000003`. Version 0.2 adds
two host fonts (3 and 4), the layer's content and the host's scroll and fade of it. Version 0.3 adds
the placement's key-value store and the log; everything else is as in 0.2.

A host loads a module only when the module's major equals the host's and the module's minor is
not greater than the host's. Otherwise the load fails with an error naming both versions, and no
export other than the four declarations (see Exports) has been called. How long a previous major
stays supported is not part of 0.3.

**A module is served the version it states.** The last column of the import table, `Since`, is the
minor in which a function was added. A host of 0.3 that loads a module stating 0.1 or 0.2 and
importing a function whose `Since` is later than the version the module states fails the load after
the declarations and before `pn_init`, with an error that names the function, the version the
module states and the version the function is since (for example `kv_get`, a module that states
0.2, and 0.3). The same holds for any two minors. A module that states 0.1 is otherwise run as
before: fonts 3 and 4 are unknown to it, so for them `draw_text` draws nothing and returns -1,
`text_width` returns -1 and `font_height` returns -1, exactly as for any unknown font id. A module
that states 0.3 may use everything.

## Module form and limits

A widget is one core WebAssembly module (no component model). It

- imports nothing but the functions of the import table, from the import module `panelator`;
- exports its one linear memory as `memory`, and no other memory exists;
- has no start function;
- has a linear memory whose module declares a maximum, and the maximum is at most
  **4 pages (256 KiB)**. A module whose memory declares no maximum, or a maximum over 4 pages, is
  refused at load. (An initial size over 4 pages is then refused as well: with no maximum by this
  rule, and with one because WebAssembly requires the initial size to be at most the maximum.)
  `memory.grow` that would pass the declared maximum returns -1 and leaves the memory as it was,
  which is WebAssembly's own rule; the call is not a trap and the run goes on. A module may declare
  a maximum below 4 pages, and growth then stops there. The limit is the module's to declare and
  the host's to check: a host reads the declared limits from the module and needs no way to cap
  growth itself, so the rule holds in an engine that has none (a browser). This is a draft limit;
  the published widget budget is [`sdk/widget-budget.md`](../sdk/widget-budget.md). For whoever builds a module: with
  the LLVM linker the maximum is the option `--max-memory=262144` (from Rust,
  `-C link-arg=--max-memory=262144`, as this repository's `.cargo/config.toml` has it); without it
  the linker declares none;
- uses only these WebAssembly features, the ones the stable Rust `wasm32-unknown-unknown` target
  enables by default: mutable globals, sign extension, non-trapping float-to-int conversion, bulk
  memory, multi-value and reference types, of which a module may use `externref` only inside
  itself (in locals, globals, tables of its own and `ref.null extern`), never in the signature of
  an import or an export. Inside use is harmless: no import returns an `externref` and no export
  receives one, so the only such value a module can hold is null, and the imports refuse tables
  and globals, so none is shared with the host. A host refuses a module only for an `externref` in
  a signature, through its signature check, and needs no other check for it. Threads, SIMD,
  exception handling, tail calls, GC, memory64, multiple memories and extended constants are never
  used.

A host that loads a module breaking any of these fails the load with an error that names the
rule and the offending import, export or feature.

## Exports

Besides `memory`, a module exports exactly these functions. A missing one, an extra one or a
wrong signature fails the load, naming it.

| Export | Signature | Meaning |
|---|---|---|
| `pn_abi_version` | `() -> i32` | the ABI version, `(major << 16) \| minor` |
| `pn_update_hz` | `() -> i32` | the declared update rate: 0 for "on data change only", 1 to 60 for that many updates a second; any other value fails the load |
| `pn_width` | `() -> i32` | the declared width in LEDs, 1 to 4096; any other value fails the load |
| `pn_height` | `() -> i32` | the declared height in LEDs, 1 to 4096; any other value fails the load |
| `pn_init` | `()` | called once, after the declarations and before any update; it may draw |
| `pn_update` | `(tick: i64)` | called when an update is due with the current tick; it may draw |

The four declarations are constant, take no host state and call no import. A host calls them once,
after instantiation and before `pn_init`, in the order of the table: `pn_abi_version`,
`pn_update_hz`, `pn_width`, `pn_height`. The order is the same on every instance a host calls them
on. A declaration can write the module's own memory and globals, which no host checks, so the state
in which `pn_init` starts may depend on the order. A host that fails the load at one declaration
(its call fails or its value is refused) need not call the ones after it. The widget's manifest states them again and says which
other sizes a placement may have (see "The manifest"); a placement's actual size is its layer's.

## Imports

Import module `panelator`. Every parameter and result is `i32` unless shown. A colour is
`0xRRGGBBAA` in one `i32`. A string or buffer is a pointer and a length in bytes into the
module's memory.

| Module | Function | Parameters | Result | Meaning | Since |
|---|---|---|---|---|---|
| `panelator` | `layer_width` | | `i32` | the layer's width | 0.1 |
| `panelator` | `layer_height` | | `i32` | the layer's height | 0.1 |
| `panelator` | `draw_fill` | `color: i32` | | set every pixel | 0.1 |
| `panelator` | `draw_pixel` | `x: i32, y: i32, color: i32` | | set one pixel | 0.1 |
| `panelator` | `draw_line` | `x0: i32, y0: i32, x1: i32, y1: i32, color: i32` | | Bresenham's line, both ends included | 0.1 |
| `panelator` | `draw_rect` | `x: i32, y: i32, w: i32, h: i32, color: i32, filled: i32` | | a rectangle, filled or its one-pixel border | 0.1 |
| `panelator` | `draw_circle` | `cx: i32, cy: i32, r: i32, color: i32, filled: i32` | | the midpoint circle, outlined or filled | 0.1 |
| `panelator` | `draw_text` | `font: i32, x: i32, y: i32, ptr: i32, len: i32, color: i32` | `i32` | draw UTF-8 text in a host font, returns the advance | 0.1 |
| `panelator` | `text_width` | `font: i32, ptr: i32, len: i32` | `i32` | the advance of a string without drawing | 0.1 |
| `panelator` | `font_height` | `font: i32` | `i32` | the font's cell height | 0.1 |
| `panelator` | `draw_image` | `name_ptr: i32, name_len: i32, frame: i32, x: i32, y: i32` | `i32` | blit a frame of a named asset | 0.1 |
| `panelator` | `config_len` | | `i32` | the length of the placement's config in bytes | 0.1 |
| `panelator` | `config_read` | `ptr: i32, cap: i32` | `i32` | copy the config's first bytes, returns the count | 0.1 |
| `panelator` | `time_unix_ms` | | `i64` | milliseconds since the Unix epoch, UTC | 0.1 |
| `panelator` | `time_utc_offset_s` | | `i32` | the timezone's offset east of UTC in seconds | 0.1 |
| `panelator` | `random_u32` | | `i32` | 32 random bits | 0.1 |
| `panelator` | `layer_content` | `width: i32, height: i32` | `i32` | give the layer a content of that size, returns 0, or -1 | 0.2 |
| `panelator` | `layer_scroll` | `vx: i32, vy: i32` | | scroll the content, in pixels a second | 0.2 |
| `panelator` | `layer_fade` | `level: i32, ticks: i32` | | fade the layer to a level over a number of ticks | 0.2 |
| `panelator` | `kv_get` | `key_ptr: i32, key_len: i32, ptr: i32, cap: i32` | `i32` | copy a value of the placement's store, returns its length, -1 or -2 | 0.3 |
| `panelator` | `kv_set` | `key_ptr: i32, key_len: i32, ptr: i32, len: i32` | `i32` | set a value of the store, returns 0 or -2, -3, -4 | 0.3 |
| `panelator` | `kv_delete` | `key_ptr: i32, key_len: i32` | `i32` | remove an entry of the store, returns 0, -1 or -2 | 0.3 |
| `panelator` | `log` | `level: i32, ptr: i32, len: i32` | `i32` | write one line to the log, returns 0 or -1, -2, -3 | 0.3 |

A string or buffer argument is a pointer `ptr`, read as an unsigned 32-bit number, and a count `n`
of bytes (`len`, `name_len`, `key_len` or `cap`). `size` is the length in bytes of the module's memory at the
time of the call, so after any `memory.grow` before it. The range lies inside the module's memory
when `n >= 0` and `ptr + n <= size`, the sum taken without wrapping. Otherwise the call is a trap:
it does not return and the placement's run ends in an error. Therefore:

- a negative `len`, `name_len` or `key_len` (`draw_text`, `text_width`, `draw_image`, `kv_get`,
  `kv_set`, `kv_delete`, `log`) is a trap, and so is a negative `cap` of `kv_get`;
- an empty range (`n == 0`) lies inside the memory when `ptr <= size` and is a trap when
  `ptr > size`, which is WebAssembly's own rule for `memory.copy` and `memory.fill`;
- the check comes before everything else the import does: a call whose range is outside the memory
  traps whatever its other arguments are (an unknown font, a missing asset, a frame that does not
  exist) and draws nothing.

The one exception is a negative `cap` of `config_read`, which names no buffer (see "Config"); a
negative `cap` of `kv_get` is a trap. The rule is called *the range rule* in the next two sections.

## The layer and the drawing rules

Each placement owns a layer of its own width and height: one RGBA pixel of 8 bits a channel per
LED, every pixel `0x00000000` when the placement starts. A layer's width and height are each 1 to
4096, the range of `pn_width` and `pn_height`. Nothing but the placement's own calls
changes it, and it keeps what was drawn between calls (retained layers, product spec 3.2).

Draw calls write the layer's *content* (see "The content, the scroll and the fade"), which is as
large as the layer unless `layer_content` (version 0.2) changed it. A draw call **sets** the pixels
it covers to the colour, alpha included; nothing is blended inside the content. Coordinates are
content pixels: origin top-left, x to the right, y down (while the content is the layer's size and
has not been scrolled, these are the layer's own pixels). Every call clips to the content, and any
`i32` coordinate or size is legal. A call's cost MUST be bounded by the content's size, not by its
arguments: the pseudo-code below defines the *set of pixels*, and a host produces exactly that set
by any method that does not overflow and does not walk pixels outside the content (clip
analytically).

The intermediate integers in the pseudo-code are **64-bit signed**; with 32-bit inputs none of
them overflows.

**Fill, pixel.** `draw_fill` sets every pixel. `draw_pixel` sets `(x, y)` when it is inside.

**Line.** `draw_line(x0, y0, x1, y1)` sets the pixels of this loop, both ends included:

```
dx = abs(x1 - x0);  dy = -abs(y1 - y0)
sx = 1 if x0 < x1 else -1;  sy = 1 if y0 < y1 else -1
err = dx + dy;  x = x0;  y = y0
loop:
    set(x, y)
    if x == x1 and y == y1: stop
    e2 = 2 * err
    if e2 >= dy: err += dy; x += sx
    if e2 <= dx: err += dx; y += sy
```

A host may use this closed form for the same pixels: with `d` the larger of `|x1 - x0|` and
`|y1 - y0|` and `m` the smaller, the pixel at step `i` (0 to `d`) along the larger axis is `m_i =
(2 * i * m + d) / (2 * d)` steps along the smaller one (ties round up; `d == 0` is one pixel). Use
128-bit integers for `2 * i * m`.

**Rectangle.** Nothing when `w <= 0` or `h <= 0`. With `filled != 0` the `w` by `h` pixels from
`(x, y)`; otherwise the pixels of that rectangle with `i == 0` or `i == w - 1` or `j == 0` or
`j == h - 1` (`i`, `j` the offsets from `(x, y)`). A rectangle of width or height 1 or 2 is
therefore the same in both modes.

**Circle.** Nothing when `r < 0`; one pixel when `r == 0`. Otherwise the integer midpoint circle:

```
x = r;  y = 0;  d = 1 - r
while x >= y:
    row(cy + y, x);  row(cy - y, x);  row(cy + x, y);  row(cy - x, y)
    y += 1
    if d < 0: d += 2 * y + 1
    else:     x -= 1;  d += 2 * (y - x) + 1
row(py, h):  filled: set every (px, py) with cx - h <= px <= cx + h
             outline: set (cx - h, py) and (cx + h, py)
```

Radius 3 outlined is 16 pixels: `(±3, 0)`, `(±3, ±1)`, `(±2, ±2)`, `(±1, ±3)`, `(0, ±3)` from the
centre. Radius 4 filled has rows of 9, 9, 7, 7 and 3 pixels from the centre row outward. A filled
circle sets every pixel between the outline's leftmost and rightmost pixel of each row.

## The content, the scroll and the fade

*Version 0.2.* The functions of this section have `Since` 0.2 in the import table. A module that
states 0.1 cannot import them (see "Version").

**The content.** What the draw calls write is the layer's *content*, a buffer of RGBA pixels that
the host shows through the layer's window (below). A layer's content is at first as large as the
layer, at position (0, 0) with speed (0, 0), so in a module that never calls the functions below
the content *is* the layer, as in 0.1. `layer_content(width, height)` returns 0 and gives the layer
a content of that size, every pixel `0x00000000`, at position (0, 0) and with speed (0, 0), also
when the size is the one it had. It returns -1 and changes nothing (not the content, not the
position, not the speed, not the level) unless each side is at least the layer's and at most 4096
and the product `width * height` is at most the larger of 32768 and the layer's own number of
pixels. Every draw call writes the content, clips to the content (not to the layer) and has a cost
bounded by the content's size. `layer_width` and `layer_height` still return the layer's, which
never changes. A 128 by 16 layer accepts 2048 by 16 and refuses 2049 by 16, 127 by 16 and 4097 by
16; a 256 by 256 layer accepts 256 by 256 and refuses 257 by 256.

**The scroll.** `layer_scroll(vx, vy)` sets the content's speed in pixels a second (60 ticks), each
component clamped to -4096 to 4096. Positive is right and down. The two axes are independent: each
has its own speed `v`, position `P` and tick `T`. At tick `t` the content's position on an axis,
whose side is `c` (the content's width for x, its height for y), is

```
n = (abs(v) * (t - T)) / 60
p = (P + sign(v) * n) mod c        the result in 0 to c - 1
```

where `T` is the tick of the call that last changed that axis's speed (0 in `pn_init`) and `P` the
position at `T` under the speed before it. The layer's pixel `(i, j)` shows the content's pixel
`((i - px) mod cw, (j - py) mod ch)`: the content wraps at its edges. On an axis whose (clamped)
speed is the one already in force a call changes nothing, `T` and `P` stay, also when the other
axis changes. So `layer_scroll(30, 7)` in `pn_init` followed by `layer_scroll(-30, 7)` at tick 10
leaves y on its first anchor, and at tick 18 the content has moved 1 pixel right and 2 down.
`(0, 0)` stops the content where it is. Drawing does not move it. The intermediates are 64-bit.
With `vx = -30` set in `pn_init` the content has moved 0 pixels at ticks 0 and 1, 1 at tick 2 and 30
at tick 60, and a widget that repeats the call in every update gives the same frames.

**The fade.** A layer has a level, 255 at first. `layer_fade(level, ticks)` takes it from its value
`F` at the tick `T` of the call to `level`, clamped to 0 to 255. With `k = t - T` the level at tick
`t` is `level` when `ticks <= 0` or `k >= ticks`, and else `F + ((level - F) * k) / ticks`
(integer division toward zero). A call with the same (clamped) `level` and the same `ticks` as the
last call changes nothing. `layer_fade(0, 45)` in `pn_init` gives the levels 255, 250, 131, 6 and 0
at ticks 0, 1, 22, 44 and 45. `layer_content` does not change the level.

**The composition.** The composition of a tick (see "Stepping and composition") shows the window
of the layer with the position and the level of that tick: `o = (opacity * level + 127) / 255` takes
the place of `opacity` in its formula. With level 255 that is `opacity`, so a frame of a module that
uses none of this does not change. The position and the level advance in every tick, also when no
update is due: a module that returns 0 from `pn_update_hz` and asks for a scroll and a fade in
`pn_init` is called once and its frames follow the rules above.

## Fonts and text

`draw_text(font, x, y, ptr, len, color)` draws the UTF-8 string of `len` bytes at `ptr` with its
first cell's top-left at `(x, y)`, on one line, setting only the pixels the glyphs have set (the
rest of each cell is untouched), and returns the advance in pixels. `text_width` returns the same
advance without drawing. `font_height` returns the font's cell height.

Version 0.1 has two fonts, both Spleen release 2.3.0 (BSD 2-Clause, product spec 3.3): font **1** is
Spleen 5x8 (cell height 8), font **2** is Spleen 8x16 (cell height 16). The ids are part of the
ABI. Their glyphs are the BDF files `sdk/conformance/fonts/spleen-5x8.bdf` and
`spleen-8x16.bdf`, unmodified from that release, with its licence beside them. A glyph's set
pixels are the BDF bitmap's one bits (most significant bit first, each row padded to a byte)
placed at `x_pen + BBX.x + column`, and `y + (FONT_ASCENT - BBX.y - BBX.height) + row`. A glyph's
advance is its `DWIDTH` x. The pen starts at `x` and moves by the advance after each code point.

A code point with no glyph in the font, and each byte that is not part of a well-formed UTF-8
sequence, draws nothing and advances by the font's bounding-box width (`FONTBOUNDINGBOX`, 5 and 8).
Well-formed is as in RFC 3629 (no overlong forms, no surrogates, nothing above U+10FFFF). An
unknown font id draws nothing and returns -1 (from `font_height` too).

**Font 3, Unifont** *(version 0.2)*. The glyphs are the BDF file of GNU Unifont release 18.0.02,
`sdk/conformance/fonts/unifont-18.0.02.bdf.gz` (gzip as the release distributes it), with the
release's `OFL-1.1.txt` beside it as `LICENSE-unifont`; panelator uses the font under the SIL Open
Font License 1.1. The rules above draw it unchanged: ascent 14, cell height 16, advance 8 or 16 by
the glyph's `DWIDTH`, and an advance of 16 (the bounding box) for a code point with no glyph. It has
57,086 glyphs, U+0000 to U+D7FF and U+F900 to U+FFFD without a gap, so control and format characters
draw Unifont's picture of them (a widget removes them itself), and a code point beyond the Basic
Multilingual Plane, an emoji for example, draws nothing and advances 16. One code point is one glyph
in its own cell: there is no combining of marks, no ligature and no right-to-left order.
`Grüße, 東京 12:34` is 136 wide.

**Font 4, Unscii-8** *(version 0.2)*. The font is Unscii-8 version 2.1 by Viznut
(<https://github.com/viznut/unscii>, commit `257b4dfeb50651510fe8b9cf4f151a148a4490e4`), in the
unmodified `fontfiles/unscii-8.hex` as `sdk/conformance/fonts/unscii-8.hex`; the README of that
commit, which holds the licence statement (public domain or CC-0, except for files this font does
not use), is beside it as `LICENSE-unscii`. It stands in the place of the truffle-shuffle of
product spec 3.3, whose licence forbids redistribution as a font. The format is a line for each
glyph, `<code point>:<bits>`, both in hex. Sixteen digits are a glyph 8 wide and thirty-two one 16
wide; either has eight rows, top to bottom, the most significant bit of a row leftmost. The glyph's
top-left is at the pen and `y`, the cell height is 8 and the advance is the glyph's width. A code
point with no glyph, and a byte that is not well-formed UTF-8, advances 8. The file has 3,191
glyphs: ASCII, Latin-1 and Latin Extended-A, box drawing and blocks, and part of Greek, Cyrillic,
the arrows and the symbols; no kana and no Han. `panelator 60 Hz` is 120 wide and `font_height(4)`
is 8.

**What text costs.** The counts are of glyph data, the times an estimate at 0.2 µs a glyph cell
pixel from the spike measurement (`dev-logs/2026-12-09-runtime-spike-measurement.md`); they are not
measurements on a board. A draw of `panelator 60 Hz` is 1,920 cell pixels (about 0.4 ms) in Spleen
8x16 and in Unifont, and 960 (0.2 ms) in Unscii-8; `Grüße, 東京 12:34` in Unifont is 2,176
(0.4 ms). A line costs what a Spleen 8x16 line of the same width costs. A content of 2,048 pixels
full of Unifont is 32,768 cell pixels, about 6.6 ms, which is over the 5500 µs budget: text
beyond about 1,700 pixels does not fit one call, and a widget draws a longer line over several
updates. A scrolled line costs no call: the host moves it, and what remains is the composition
that every layer pays (208 µs measured for an opaque 128 by 16 layer, about 450 µs when blended).
Text that changes is drawn when it changes, not every tick. What a text call in each font and a
scrolled full-panel layer measured on the board is in
[`sdk/widget-budget.md`](../sdk/widget-budget.md).

## Assets

`draw_image(name_ptr, name_len, frame, x, y)` sets the content's pixels from frame `frame` (from 0)
of the asset whose name is the UTF-8 string given, its top-left at `(x, y)`, each pixel with alpha
255, clipped, and returns 0. It returns -1 and draws nothing when the host has no asset of that
name, and -2 when the frame does not exist (negative or at least the frame count).

An asset is frames of raw RGB, 3 bytes a pixel, rows top to bottom, frames one after another.
Its name, width, height and frame count are the host's metadata (in a scene, below). The module
never holds the image bytes: the board only blits (product spec 5.3).

An asset's width and height are each 1 to 4096, the range of a layer's. Its frame count is at least
1. Its length in bytes, `width * height * frames * 3`, is at most 2147483647 (2^31 - 1), so its
frame count is at most `2147483647 / (width * height * 3)` with integer division, and never more
than 715827882. A host that checks the three in that order, the last in the divided form, computes
nothing above 2^31.

## Config

A placement's config is one JSON document in UTF-8 whose top level is an object; a placement with
no config has `{}`. `config_len` returns its length in bytes; `config_read(ptr, cap)` copies its
first `min(cap, length)` bytes to `ptr` and returns that count. The document does not change during
a placement's life in 0.1.

**The buffer.** For `cap >= 0` the buffer is the range `ptr`, `cap` of "Imports", and all of it must
lie inside the module's memory, not only the bytes copied, else the call traps; so `cap == 0` with
`ptr > size` is a trap. A negative `cap` names no buffer: the call copies nothing, returns 0 and
does not trap, whatever `ptr` is.

**The bytes.** The bytes `config_len` counts and `config_read` copies are the config in the
canonical form of [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785), the JSON Canonicalization
Scheme:

- no whitespace;
- the members of every object in ascending order of their names compared as sequences of UTF-16
  code units;
- a string written with only `"`, `\` and U+0000 to U+001F escaped (`\"`, `\\`, the short forms
  `\b`, `\t`, `\n`, `\f`, `\r`, and `\u00xx` in lowercase hex for the rest) and every other character
  as itself in UTF-8;
- a number written as ECMAScript writes the IEEE 754 double nearest to it (the shortest digits that
  give the same double back: `1.0` and `1e2` are `1` and `100`, `-0` is `0`, `1e21` is `1e+21`).

The bytes therefore do not depend on how the config was written in a scene file or stored, nor on
the order in which a host's map holds the members. Where a config's text repeats a member name
within one object, the last member is the one that counts. A config that holds a number outside the
range of a double, or a string that is not well-formed Unicode (an unpaired surrogate), is not a
config, and a host refuses its scene, naming the placement.

A config's text, the bytes a module reads, and their count:

```
{ "text": "panelator 60 Hz" }       {"text":"panelator 60 Hz"}      26 bytes
{"b":1,"a":2}                       {"a":2,"b":1}                   13 bytes
{"n":[1.0,1e2,-0,0.5,1e21]}         {"n":[1,100,0,0.5,1e+21]}       25 bytes
{"a":1,"a":2}                       {"a":2}                          7 bytes
```

**Depth.** A config nests at most **64** containers, inclusive. Its depth is the largest number of
objects and arrays on a path that starts with the config's root object: the root is depth 1, each
object or array inside it adds 1, and scalar values and member names add nothing. An empty
container counts:

```
{}             depth 1
{"a":0}        depth 1
{"a":[]}       depth 2
{"a":{}}       depth 2
{"a":[{}]}     depth 3
```

The scene, the placement and a wire message around the config are not counted, siblings do not add
to each other, and a brace or bracket inside a string (a member name too, escaped or not) is not a
container. In JSON text the bound holds for every member value as written, including one that a
repeated member name later overwrites: last-member-wins does not erase a depth fault. For a config
already built as an object it holds for the object's and array's actual paths. A host that is given
a scene with a config deeper than 64 refuses the scene before it calls any of its widgets, naming
the placement and its config, the depth rule and the bound 64. It does not truncate the config and
accepts no larger limit of its own. A config of depth 64 is accepted, subject to the other limits.

## The key-value store

*Version 0.3.* The functions `kv_get`, `kv_set` and `kv_delete` have `Since` 0.3.

A *store* is a set of entries, each a key and a value, with no order. The caps are part of the ABI:

| Cap | Value |
|---|---|
| a key | 1 to 32 bytes, each from `0x21` to `0x7E` (printable ASCII without the space) |
| a value | 0 to 1024 bytes, any bytes |
| a store's entries | at most 64 |
| a store's size | at most 4096 bytes, the sum over its entries of the key's length plus the value's length |

A key that breaks its rule is *not valid*. The range rule holds for every pointer and count of
the three functions, and is checked before everything else.

**`kv_get(key_ptr, key_len, ptr, cap)`.** The range rule holds for both ranges, the key's and the
buffer's (`ptr`, `cap`), the whole buffer and not only the bytes copied; a negative `cap` is a
trap, unlike `config_read`'s. Then: given a key that is not valid, it returns -2. Given a key with
no entry, it returns -1. Otherwise it copies the value's first `min(cap, length)` bytes to `ptr`
and returns the value's whole length, so a module learns a length with `cap` 0 and sees that a
buffer was too small. Given a value `panelator` and `cap` 4, it returns 9 and the buffer holds
`pane`.

**`kv_set(key_ptr, key_len, ptr, len)`.** The range rule holds for both ranges. Then, in this
order: given a key that is not valid, it returns -2; given `len` over 1024, -3; given a set after
which the store would have more than 64 entries or more than 4096 bytes, counted with the key's
earlier entry taken out, -4. Otherwise the entry of that key has the value, and it returns 0. A
set that does not return 0 changes nothing: an earlier value of the key stays. Given a store of
exactly 4096 bytes, a set that replaces a value with one of the same length returns 0, and one a
byte longer returns -4. A value of 0 bytes is a value: its entry exists.

**`kv_delete(key_ptr, key_len)`.** The range rule holds. Given a key that is not valid, it returns
-2; given a key with no entry, -1; otherwise the entry is removed, its bytes and its place in the
count are free at once, and it returns 0.

**Whose store it is and how long it lasts.**

- A store belongs to one placement and its widget. No call reaches another placement's store:
  given two placements of one module, when the first sets a key, the second's `kv_get` of it
  returns -1.
- A set or delete that returned 0 holds for every later call of the placement at once. No store
  call waits for a device's flash: a call's cost is bounded by the bytes of one key and one value.
- The store survives a restart. A host keeps every set and delete that returned 0 across a
  restart it carries out itself (an update, a reset it was asked for), and across a loss of power
  or a crash that comes 60 seconds or more after the call. After an earlier loss the store is the
  store as it was after one of the placement's calls, none older than the last one made 60
  seconds or more before the loss: whole values only, never part of one, and never a value the
  widget did not set. A host may keep values sooner.
- The store is removed with the placement: when the placement is removed, or is given another
  widget, the host removes its store, and a placement made later under the same name starts empty.
  A change of the placement's config, size or position keeps it. What names a placement is the
  host's: on a device, the screen and the placement's `id` of the screen config.
- A placement whose store is empty, and a module that never calls the three functions, cost a host
  nothing it must keep.

## The log

*Version 0.3.* The function `log` has `Since` 0.3.

**`log(level, ptr, len)`: one line with a level.** `level` is 0 `debug`, 1 `info`, 2 `warn` or 3
`error`. The text is at most 256 bytes of well-formed UTF-8 (as defined under "Fonts and text").
The range rule holds for the text. Then, in this order: given another level, it returns -2; given
`len` over 256, or text that is not well-formed, -3; given an allowance of 0 (below), -1.
Otherwise the host takes the line and returns 0. In the line the host takes, each byte from `0x00`
to `0x1F` and each `0x7F` is a space (`0x20`), so a line is one line; nothing else is changed, and
an empty text is a line. A host cuts nothing: a text over 256 bytes is refused, and the SDK does
the cutting. A return of 0 says the host took the line, not that anyone will read it: what a host
does with a line it took (a board sends it when it is online and may drop it when it is not) is the
host's.

**The rate.** Each placement has an allowance of its own, 16 at first, the number of lines of one
`widget_logs` message. A line that returns 0 takes 1 from it; a call that returns -1, -2 or -3
takes nothing. At every tick `t > 0` that is a multiple of 60, before the tick's updates, an
allowance below 16 gains 1. So a placement can write 16 lines at once and one line a second for as
long as it likes, and what it writes takes nothing from another placement. Given a module at 60 Hz
that calls `log` four times in every update and never in `pn_init`, the lines taken and the calls
that returned -1, counted after the update of the tick, are:

| Tick | 0 | 3 | 4 | 59 | 60 | 61 | 600 |
|---|---|---|---|---|---|---|---|
| taken | 4 | 16 | 16 | 16 | 17 | 17 | 26 |
| returned -1 | 0 | 0 | 4 | 224 | 227 | 231 | 2378 |

## Time, timezone and random

`time_unix_ms` is the current time in milliseconds since the Unix epoch, UTC.
`time_utc_offset_s` is the offset of the board's timezone in effect at that time, in seconds east
of UTC. `random_u32` returns 32 random bits. A widget takes local time as
`time_unix_ms / 1000 + time_utc_offset_s`. In the conformance profile all three are fixed by the
scene (below) so that frames repeat.

**Before a device knows the time.** A device learns the time from its backend. Until it first does,
`time_unix_ms` counts from 0 at boot (1970-01-01T00:00:00Z), and `time_utc_offset_s` is the offset of
the board's stored timezone at that time (0 when it has none). The simulator and the test host
always know the time.

## Stepping and composition

**When a widget is called.** For a placement with declared rate `hz`, an update is due at tick `t`
when `t == 0`, or when `hz > 0` and `(t * hz) / 60 != ((t - 1) * hz) / 60`. So 60 Hz is every
tick, 30 Hz every second tick, 1 Hz every 60th, and a widget whose update was skipped on a device
still sees the true tick. With `hz == 0` the only update of version 0.1 is the one at tick 0.
Within a tick, due placements are updated in ascending z, ties by their order in the scene; all
updates of a tick come before its composition.

**Composition.** The position and the level of the layer at the tick (see "The content, the scroll
and the fade") apply: the layer's window is what is composed, and `opacity` is replaced by `o` of
that section. The panel's width and height are each 1 to 16384. The frame is the panel's width
by height, RGB, 8 bits a channel, black. Layers are
applied in ascending z, ties in scene order, each at its `(x, y)`, clipped to the panel. For a
layer pixel with channels `s` and alpha `pa`, and the placement's `opacity` (0 to 255),
`a = (pa * opacity + 127) / 255`, and each channel becomes
`(s * a + d * (255 - a) + 127) / 255`, where `d` is the frame's value under it.

**Overrun.** A trap, or a call that uses more than the host's fuel limit, ends the placement's
run in an error naming the placement, the export and the tick. (Fuel is the test host's;
what a board does on an overrun is a later part of the ABI.)

## The manifest

A widget's manifest is a JSON file in the format of `schemas/product/widget-manifest.schema.json`,
kept beside the module (the built-in clock's is `widgets/clock/manifest.json`). No host reads it:
the caps of the store and the log are the ABI's whatever a widget declared.

A module and its manifest agree: the manifest's `abi` is the version `pn_abi_version` states
(`major.minor`), its `update_hz` is `pn_update_hz`, and its `size.default` is `pn_width` by
`pn_height`, so the declared size is the manifest's default size. The manifest's `storage_bytes`
(product spec 10's storage use) is the most the widget says its store will hold, counted as "The
key-value store" counts, and it is what the permission sheet of product spec 9.1 shows. It is 0
exactly when the module imports none of `kv_get`, `kv_set` and `kv_delete`, and never over 4096.
`panelator-test-host manifest <manifest.json> <module.wasm>` checks these three fields and
`storage_bytes` against the cap and against the module's imports, and nothing else.

A placement's layer may have any size the manifest's `size` allows, from `min` to `max` (for a
widget that is not `resizable`, the default size only). The module learns it from `layer_width`
and `layer_height`; it does not change during the placement's life, and the module draws for the
size it has.

The manifest's `config_schema` is the JSON Schema of the config document. A host hands the config
over without checking it against the schema, so a module treats a member that is missing or does
not fit as its default and never traps on a config.

## The conformance profile

`sdk/conformance/` holds the scenes, fonts, assets and golden frames; its `README.md` says how a
host uses them. A scene is a JSON file with: `abi` (`"0.1"`, `"0.2"` or `"0.3"`, the lowest version a host
needs to run it; a host refuses a scene of a later version than its own, naming the field, and in
the suite the value is the highest version its modules state); `panel` (`width`, `height`);
`start_unix_ms`; `utc_offset_s`; `ticks`, the ascending list of ticks to capture; `assets` (each
`name`, `file` relative to `sdk/conformance/assets/`, `width`, `height`, `frames`; the file's length
is their product times 3); and `placements`, each with `module` (a module's name: the file `<name>.wasm`), `x`, `y`,
`width`, `height`, `z`, `opacity`, `config` (a JSON object), `seed` (a non-zero 32-bit number) and, in a scene whose `abi` is
`"0.3"` only, `store`. A host rejects a scene with an unknown or missing field, naming it. It refuses a scene whose
`panel`'s or whose placement's `width` or `height` is outside the ranges above (1 to 16384 for the
panel, 1 to 4096 for a placement), naming the field, and a scene with a `config` that is not a
config, naming the placement. It refuses a scene with an asset whose `width`, `height` or
`frames` is outside the bounds of "Assets", naming the asset. A placement is given its `config` in the canonical form of "Config".

In a scene whose `abi` is `"0.3"` every placement has the field `store`, a JSON object: each
member's name is a key and its value a string whose UTF-8 bytes are the value. It is what the
placement's store holds when `pn_init` is called, as an earlier run left it; `{}` is an empty
store. In a scene of an earlier `abi` the field is unknown and the scene is rejected, as for any
unknown field. A host refuses a scene whose `store` breaks a cap of "The key-value store", or has a
member that is not a string, naming the placement.

Running a scene also gives its *log*: the lines the host took, in the order it took them, each with
the tick (0 for `pn_init`), the placement's index in the scene, the level's name and the text. For
a scene whose `abi` is `"0.3"` the golden directory holds it beside the frames, as
`golden/<scene>/log.json`: `{ "scene": "<name>", "lines": [{ "tick": 0, "placement": 0, "level":
"info", "text": "..." }] }`. The test host writes and compares it for such scenes only. A host that
cannot show its lines to a test compares the frames alone.

Running a scene: every placement is loaded, given a layer of its `width` by `height`, and `pn_init`
is called in scene order; then for each tick from 0 to the last captured one, the due updates run
and the frame is composed. During `pn_init` and tick `t`, `time_unix_ms` is
`start_unix_ms + (t * 1000) / 60` (with `t = 0` for `pn_init`), `time_utc_offset_s` is the scene's,
and each placement's `random_u32` is xorshift32 on its own state, starting at its `seed`
(`x ^= x << 13; x ^= x >> 17; x ^= x << 5`, on 32 bits, the new `x` returned). The first three
values for seed 1 are 270369, 67634689 and 2647435461; for seed 2, 540738, 134253570 and 697882754;
for seed 3, 811107, 201886211 and 3025432647 (as `i32` they are the same bits).

The suite's scenes are the four spike scenes `spike-clock`, `spike-scroll`, `spike-image` and
`spike` (modules `spike-clock`, `spike-scroll` and `spike-image`), the four clock scenes
`clock-default`, `clock-minimum`, `clock-formats` and `clock-zones` (module `clock`), the two image
scenes `image-default` and `image-minimum` (module `image`) and the three
scenes of 0.2, `conf-fonts`, `conf-scroll` and `conf-fade` (modules `conf-text` and `conf-motion`)
and the three scenes of 0.3, `conf-store-full`, `conf-store-oversize` and `conf-log-flood` (modules
`conf-store` and `conf-log`), the modules being no product widgets: sixteen in all. `conf-text` has rate 0 and draws the config's `text`
in the font of id `font` at (0, 0), then a one-pixel line of the font's height at the returned
advance. `conf-motion` has rate 1: in `pn_init` it sets the content size, draws the config's `text`
in Unifont and a one-pixel border around the content, and asks for the config's scroll and fade;
in the update at tick 60 it asks for the config's second scroll and fade, where given.
`conf-fonts` shows four rows of text in fonts 3, 4 and 2; `conf-scroll` a line, a tall content and
a layer-sized content moving; `conf-fade` fades over the image of `spike-image`. `conf-store` has rate 0: in `pn_init` it carries out the config's `ops` (`set`, `get`, `delete`
and `fill`) in order and draws each result as a decimal number in a grid, and after the result of
a `get` that copied bytes, those bytes. `conf-log` has rate 60: with the config's `burst` it calls
`log` that many times in every update and draws the lines taken and dropped; with `probe` it
writes seven lines in `pn_init` and draws how many were taken. `conf-store-full` shows a full
store, `conf-store-oversize` an oversized value and the keys that are not valid, and
`conf-log-flood` a flood of log lines against the allowance. A host is not given a scene whose
`abi` is later than its own version.

A golden frame is a composed frame: `golden/<scene>/tick-<n>.png` (8-bit RGB PNG) and
`golden/<scene>/frames.json` with the scene's name, the panel size and, per captured tick, the
SHA-256 in hex of the frame's raw bytes (RGB, rows top to bottom). A host that cannot read PNG
compares the hashes.

## Not in 0.3

Left to later versions of the ABI (product spec 3.2 and 3.3): data feeds and feed age, events,
uploaded fonts, easing, loops and transitions, the overrun and inactive-screen rules, ABI range enforcement and how long a previous major
is supported.
