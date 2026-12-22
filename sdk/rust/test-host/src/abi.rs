//! What `docs/widget-abi.md` fixes, as data: the version, the exports, the imports.

/// The host's ABI version, major.
pub const MAJOR: u32 = 0;
/// The host's ABI version, minor.
pub const MINOR: u32 = 3;
/// The largest maximum a module's memory may declare, in 64 KiB pages.
pub const MAX_PAGES: u64 = 4;

/// A value type of the ABI's function signatures.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ty {
    /// 32-bit integer.
    I32,
    /// 64-bit integer.
    I64,
}

impl Ty {
    /// The name the document uses.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Ty::I32 => "i32",
            Ty::I64 => "i64",
        }
    }
}

/// One function of a signature table.
#[derive(Debug)]
pub struct Func {
    /// The function's name.
    pub name: &'static str,
    /// Parameter types.
    pub params: &'static [Ty],
    /// The result type, if any.
    pub result: Option<Ty>,
    /// The minor version that added the function (the document's `Since`).
    pub since: u32,
}

use Ty::{I32, I64};

const fn f(name: &'static str, params: &'static [Ty], result: Option<Ty>) -> Func {
    Func {
        name,
        params,
        result,
        since: 1,
    }
}

const fn g(name: &'static str, params: &'static [Ty], result: Option<Ty>) -> Func {
    Func {
        name,
        params,
        result,
        since: 2,
    }
}

const fn h(name: &'static str, params: &'static [Ty], result: Option<Ty>) -> Func {
    Func {
        name,
        params,
        result,
        since: 3,
    }
}

/// The caps of a placement's key-value store (AC-2 of spec 374).
pub const KV_MAX_KEY: usize = 32;
/// The longest value of a store, in bytes.
pub const KV_MAX_VALUE: usize = 1024;
/// The most entries of a store.
pub const KV_MAX_ENTRIES: usize = 64;
/// The most bytes of a store: keys plus values.
pub const KV_MAX_BYTES: usize = 4096;
/// The longest line `log` takes, in bytes.
pub const LOG_MAX_LINE: usize = 256;
/// The allowance of log lines a placement starts with and regains up to.
pub const LOG_ALLOWANCE: u32 = 16;

/// The exports besides `memory`.
pub const EXPORTS: &[Func] = &[
    f("pn_abi_version", &[], Some(I32)),
    f("pn_update_hz", &[], Some(I32)),
    f("pn_width", &[], Some(I32)),
    f("pn_height", &[], Some(I32)),
    f("pn_init", &[], None),
    f("pn_update", &[I64], None),
];

/// The imports, all from the module `panelator`, with the minor that added each.
pub const IMPORTS: &[Func] = &[
    f("layer_width", &[], Some(I32)),
    f("layer_height", &[], Some(I32)),
    f("draw_fill", &[I32], None),
    f("draw_pixel", &[I32, I32, I32], None),
    f("draw_line", &[I32, I32, I32, I32, I32], None),
    f("draw_rect", &[I32, I32, I32, I32, I32, I32], None),
    f("draw_circle", &[I32, I32, I32, I32, I32], None),
    f("draw_text", &[I32, I32, I32, I32, I32, I32], Some(I32)),
    f("text_width", &[I32, I32, I32], Some(I32)),
    f("font_height", &[I32], Some(I32)),
    f("draw_image", &[I32, I32, I32, I32, I32], Some(I32)),
    f("config_len", &[], Some(I32)),
    f("config_read", &[I32, I32], Some(I32)),
    f("time_unix_ms", &[], Some(I64)),
    f("time_utc_offset_s", &[], Some(I32)),
    f("random_u32", &[], Some(I32)),
    g("layer_content", &[I32, I32], Some(I32)),
    g("layer_scroll", &[I32, I32], None),
    g("layer_fade", &[I32, I32], None),
    h("kv_get", &[I32, I32, I32, I32], Some(I32)),
    h("kv_set", &[I32, I32, I32, I32], Some(I32)),
    h("kv_delete", &[I32, I32], Some(I32)),
    h("log", &[I32, I32, I32], Some(I32)),
];

/// The signature of `f` as one string, `(i32,i32)->i32`, the form the tests compare.
#[must_use]
pub fn signature(f: &Func) -> String {
    let params: Vec<_> = f.params.iter().map(|t| t.name()).collect();
    format!(
        "({})->{}",
        params.join(","),
        f.result.map_or("()", Ty::name)
    )
}

/// Whether a placement's update is due at `tick` (AC-5 of spec 107, "When a widget is called").
#[must_use]
pub fn update_due(hz: u32, tick: u64) -> bool {
    if tick == 0 {
        return true;
    }
    hz > 0
        && (u128::from(tick) * u128::from(hz)) / 60 != (u128::from(tick - 1) * u128::from(hz)) / 60
}

/// The xorshift32 step of the conformance profile; returns the new state, which is the value.
#[must_use]
pub fn xorshift32(mut x: u32) -> u32 {
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    x
}
