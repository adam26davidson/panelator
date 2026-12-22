//! Loading a module (the rules of the document's "Module form and limits" and "Exports") and
//! running its exports against a layer, with the host imports.

use std::collections::HashMap;
use std::fmt;
use std::rc::Rc;

use wasmi::{
    Caller, Config, Engine, Error, Extern, Linker, Module, Store, StoreLimits, StoreLimitsBuilder,
    TypedFunc, ValType,
};

use crate::abi::{self, EXPORTS, IMPORTS, MAX_PAGES};
use crate::font::{self, Fonts};
use crate::motion::{self, Motion};
use crate::raster::Layer;

/// A load failed: the rule that was broken and what broke it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoadError {
    /// The rule, for example `imports` or `feature simd`.
    pub rule: String,
    /// The offending import, export, feature or versions.
    pub detail: String,
}

impl fmt::Display for LoadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.rule, self.detail)
    }
}

impl std::error::Error for LoadError {}

fn bad(rule: &str, detail: impl Into<String>) -> LoadError {
    LoadError {
        rule: rule.to_string(),
        detail: detail.into(),
    }
}

/// An image the host can blit.
#[derive(Debug, Clone)]
pub struct Asset {
    /// Width in pixels.
    pub width: usize,
    /// Height in pixels.
    pub height: usize,
    /// Number of frames.
    pub frames: usize,
    /// Raw RGB, rows top to bottom, frames one after another.
    pub data: Vec<u8>,
}

/// The assets of a scene by name.
pub type Assets = HashMap<String, Asset>;

/// What a placement is given.
pub struct Setup {
    /// Layer width.
    pub width: usize,
    /// Layer height.
    pub height: usize,
    /// The config document (a JSON object).
    pub config: Vec<u8>,
    /// The xorshift32 seed (non-zero).
    pub seed: u32,
    /// The assets of the scene.
    pub assets: Rc<Assets>,
    /// The fuel each call may use.
    pub fuel: u64,
    /// What the placement's store holds when `pn_init` is called.
    pub store: KvStore,
}

/// A placement's key-value store: key bytes to value bytes.
pub type KvStore = std::collections::BTreeMap<Vec<u8>, Vec<u8>>;

/// One line of the log a placement wrote, as the host took it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogLine {
    /// The tick of the call; 0 for `pn_init`.
    pub tick: u64,
    /// The level, 0 to 3.
    pub level: i32,
    /// The text, control bytes already turned into spaces.
    pub text: String,
}

/// The name of a log level.
#[must_use]
pub fn level_name(level: i32) -> &'static str {
    match level {
        0 => "debug",
        1 => "info",
        2 => "warn",
        _ => "error",
    }
}

/// The size of a store as AC-2 counts it: the keys' and the values' bytes.
#[must_use]
pub fn store_bytes(store: &KvStore) -> usize {
    store.iter().map(|(k, v)| k.len() + v.len()).sum()
}

/// Whether `key` is valid (AC-2).
#[must_use]
pub fn key_valid(key: &[u8]) -> bool {
    (1..=abi::KV_MAX_KEY).contains(&key.len()) && key.iter().all(|b| (0x21..=0x7E).contains(b))
}

/// `kv_set` on a store: 0, -2 (key), -3 (value too long) or -4 (full).
fn store_set(store: &mut KvStore, key: &[u8], value: &[u8]) -> i32 {
    if !key_valid(key) {
        return -2;
    }
    if value.len() > abi::KV_MAX_VALUE {
        return -3;
    }
    let (entries, bytes) = match store.get(key) {
        Some(old) => (store.len(), store_bytes(store) - key.len() - old.len()),
        None => (store.len() + 1, store_bytes(store)),
    };
    if entries > abi::KV_MAX_ENTRIES || bytes + key.len() + value.len() > abi::KV_MAX_BYTES {
        return -4;
    }
    store.insert(key.to_vec(), value.to_vec());
    0
}

impl Setup {
    /// A 1 by 1 layer, config `{}`, no assets: enough to read a module's declarations.
    #[must_use]
    pub fn minimal() -> Setup {
        Setup {
            width: 1,
            height: 1,
            config: b"{}".to_vec(),
            seed: 1,
            assets: Rc::new(Assets::new()),
            fuel: DEFAULT_FUEL,
            store: KvStore::new(),
        }
    }
}

/// The default fuel limit of one call to an export.
pub const DEFAULT_FUEL: u64 = 10_000_000;

/// The host state a module's imports work on.
pub struct State {
    /// The layer's content: what the draw calls write. As large as the layer until
    /// `layer_content` gives it another size.
    pub layer: Layer,
    layer_w: usize,
    layer_h: usize,
    motion: Motion,
    tick: u64,
    minor: u32,
    glyphs: u64,
    cells: u64,
    config: Vec<u8>,
    assets: Rc<Assets>,
    fonts: Rc<Fonts>,
    time_ms: i64,
    offset_s: i32,
    rng: u32,
    limits: StoreLimits,
    kv: KvStore,
    allowance: u32,
    lines: Vec<LogLine>,
}

/// What `inspect` reports of a module.
#[derive(Debug, Clone)]
pub struct Info {
    /// `pn_abi_version`.
    pub abi_version: u32,
    /// `pn_update_hz`.
    pub update_hz: u32,
    /// `pn_width`.
    pub width: u32,
    /// `pn_height`.
    pub height: u32,
    /// The imports as `module.name`.
    pub imports: Vec<String>,
    /// The memory's declared initial size in pages.
    pub memory_pages: u64,
    /// The memory's declared maximum in pages, at most [`MAX_PAGES`].
    pub memory_max_pages: u64,
}

/// A loaded, instantiated module with its layer.
pub struct Instance {
    store: Store<State>,
    init: TypedFunc<(), ()>,
    update: TypedFunc<i64, ()>,
    /// The module's declarations and imports.
    pub info: Info,
    fuel: u64,
    cost: CallCost,
}

/// What one call of `pn_init` or `pn_update` used.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CallCost {
    /// Fuel consumed.
    pub fuel: u64,
    /// Glyphs drawn by `draw_text` (code points that have a glyph).
    pub glyphs: u64,
    /// The sum of the drawn glyphs' width times height.
    pub cells: u64,
}

fn engine_config(strict: bool, without: Option<&str>) -> Config {
    let mut c = Config::default();
    c.consume_fuel(true);
    let off = |name: &str| strict || without == Some(name);
    c.allow_start_fn(!off("start function"));
    c.wasm_tail_call(!off("tail-call"));
    c.wasm_multi_memory(!off("multi-memory"));
    c.wasm_memory64(!off("memory64"));
    c.wasm_extended_const(!off("extended-const"));
    c.wasm_wide_arithmetic(!off("wide-arithmetic"));
    c.wasm_custom_page_sizes(!off("custom-page-sizes"));
    c
}

const FORBIDDEN: &[&str] = &[
    "start function",
    "tail-call",
    "multi-memory",
    "memory64",
    "extended-const",
    "wide-arithmetic",
    "custom-page-sizes",
];

fn compile(wasm: &[u8]) -> Result<(Engine, Module), LoadError> {
    if wasm.get(4..8) == Some(&[0x0d, 0x00, 0x01, 0x00]) {
        return Err(bad("module form", "a component, not a core module"));
    }
    // Find the first forbidden feature the module needs: it is valid with everything on and
    // invalid once that one is off.
    let all = Engine::new(&engine_config(false, None));
    if let Err(e) = Module::new(&all, wasm) {
        let text = e.to_string();
        if text.to_lowercase().contains("simd") || text.contains("v128") {
            return Err(bad(
                "feature simd",
                format!("the module uses SIMD, which ABI 0.3 never allows: {text}"),
            ));
        }
        return Err(bad(
            "module form",
            format!("not a valid core module with the supported features: {e}"),
        ));
    }
    for name in FORBIDDEN {
        let engine = Engine::new(&engine_config(false, Some(name)));
        if Module::new(&engine, wasm).is_err() {
            return Err(if *name == "start function" {
                bad("start function", "the module has a start function")
            } else {
                bad(
                    &format!("feature {name}"),
                    format!("the module uses {name}, which ABI 0.3 never allows"),
                )
            });
        }
    }
    let engine = Engine::new(&engine_config(true, None));
    let module = Module::new(&engine, wasm).map_err(|e| bad("module form", e.to_string()))?;
    Ok((engine, module))
}

fn ty_name(t: ValType) -> &'static str {
    match t {
        ValType::I32 => "i32",
        ValType::I64 => "i64",
        ValType::F32 => "f32",
        ValType::F64 => "f64",
        _ => "other",
    }
}

fn sig_of(params: &[ValType], results: &[ValType]) -> String {
    let p: Vec<_> = params.iter().copied().map(ty_name).collect();
    let r = match results {
        [] => "()",
        [one] => ty_name(*one),
        _ => "multi",
    };
    format!("({})->{r}", p.join(","))
}

/// The declared limits `(initial, maximum)` of the module's memory, refusing a memory that
/// declares no maximum or one over [`MAX_PAGES`].
fn memory_limits(initial: u64, maximum: Option<u64>) -> Result<(u64, u64), LoadError> {
    match maximum {
        Some(max) if max <= MAX_PAGES => Ok((initial, max)),
        Some(max) => Err(bad(
            "memory",
            format!(
                "the memory declares initial {initial} and maximum {max} pages, the limit is a \
                 maximum of {MAX_PAGES} pages"
            ),
        )),
        None => Err(bad(
            "memory",
            format!(
                "the memory declares initial {initial} page(s) and no maximum, it must declare a \
                 maximum of at most {MAX_PAGES} pages"
            ),
        )),
    }
}

/// The memory's declared initial size and maximum, and the imports.
type Shape = ((u64, u64), Vec<String>);

fn check_shape(module: &Module) -> Result<Shape, LoadError> {
    let mut imports = vec![];
    for imp in module.imports() {
        let id = format!("{}.{}", imp.module(), imp.name());
        let wasmi::ExternType::Func(ft) = imp.ty() else {
            return Err(bad(
                "imports",
                format!("{id} is not a function; a module imports only functions of ABI 0.3"),
            ));
        };
        if imp.module() != "panelator" {
            return Err(bad(
                "imports",
                format!("{id}: imports come from the module `panelator` only"),
            ));
        }
        let Some(def) = IMPORTS.iter().find(|d| d.name == imp.name()) else {
            return Err(bad("imports", format!("{id} is not an import of ABI 0.3")));
        };
        let got = sig_of(ft.params(), ft.results());
        if got != abi::signature(def) {
            return Err(bad(
                "imports",
                format!(
                    "{id} has signature {got}, the ABI says {}",
                    abi::signature(def)
                ),
            ));
        }
        imports.push(id);
    }
    let mut limits = None;
    let mut seen = vec![];
    for exp in module.exports() {
        let name = exp.name();
        match exp.ty() {
            wasmi::ExternType::Memory(mt) if name == "memory" => {
                limits = Some(memory_limits(mt.minimum(), mt.maximum())?);
            }
            wasmi::ExternType::Func(ft) => {
                let Some(def) = EXPORTS.iter().find(|d| d.name == name) else {
                    return Err(bad(
                        "exports",
                        format!("{name} is not an export of ABI 0.3"),
                    ));
                };
                let got = sig_of(ft.params(), ft.results());
                if got != abi::signature(def) {
                    return Err(bad(
                        "exports",
                        format!(
                            "{name} has signature {got}, the ABI says {}",
                            abi::signature(def)
                        ),
                    ));
                }
                seen.push(def.name);
            }
            _ => {
                return Err(bad(
                    "exports",
                    format!("{name} is not an export of ABI 0.3"),
                ));
            }
        }
    }
    for def in EXPORTS {
        if !seen.contains(&def.name) {
            return Err(bad(
                "exports",
                format!("the export {} is missing", def.name),
            ));
        }
    }
    let limits = limits.ok_or_else(|| {
        bad(
            "memory",
            "the module does not export its memory as `memory`",
        )
    })?;
    Ok((limits, imports))
}

/// Refuses a module that states a minor below the `Since` of a function it imports.
fn check_since(module: &Module, minor: u32, version: u32) -> Result<(), LoadError> {
    for imp in module.imports() {
        if let Some(def) = IMPORTS.iter().find(|d| d.name == imp.name())
            && def.since > minor
        {
            return Err(bad(
                "imports",
                format!(
                    "{}.{} is since ABI {}.{}, the module states ABI {}.{}",
                    imp.module(),
                    imp.name(),
                    abi::MAJOR,
                    def.since,
                    version >> 16,
                    version & 0xFFFF
                ),
            ));
        }
    }
    Ok(())
}

/// Calls the declaration `name`, which takes no host state and calls no import.
fn declare(
    instance: wasmi::Instance,
    store: &mut Store<State>,
    fuel: u64,
    name: &str,
) -> Result<i32, LoadError> {
    let f = instance
        .get_typed_func::<(), i32>(&*store, name)
        .map_err(|e| bad("exports", format!("{name}: {e}")))?;
    store
        .set_fuel(fuel)
        .map_err(|e| bad("instantiate", e.to_string()))?;
    f.call(&mut *store, ())
        .map_err(|e| bad("declaration", format!("{name} failed: {e}")))
}

fn trap(msg: impl Into<String>) -> Error {
    Error::new(msg.into())
}

/// The bytes `[ptr, ptr + len)` of the module's memory, or a trap: `ptr` is unsigned, a negative
/// `len` is a trap, and an empty range is inside when `ptr` is at most the memory's size.
fn range(mem: &[u8], ptr: i32, len: i32, what: &str) -> Result<std::ops::Range<usize>, Error> {
    let (p, n) = (ptr.cast_unsigned() as usize, usize::try_from(len).ok());
    match n.and_then(|n| p.checked_add(n).map(|end| (p, end))) {
        Some((p, end)) if end <= mem.len() => Ok(p..end),
        _ => Err(trap(format!(
            "{what}: pointer {ptr} length {len} is outside the module's memory of {} bytes",
            mem.len()
        ))),
    }
}

/// Registers the 23 imports; returns the names registered.
///
/// # Errors
/// If the linker refuses a definition.
#[allow(
    clippy::too_many_lines,
    reason = "one registration per import, in the document's order"
)]
pub fn register(linker: &mut Linker<State>) -> Result<Vec<&'static str>, Error> {
    let mut names = vec![];
    macro_rules! reg {
        ($name:literal, $f:expr) => {{
            linker.func_wrap("panelator", $name, $f)?;
            names.push($name);
        }};
    }
    reg!("layer_width", |c: Caller<'_, State>| i32::try_from(
        c.data().layer_w
    )
    .unwrap_or(i32::MAX));
    reg!("layer_height", |c: Caller<'_, State>| i32::try_from(
        c.data().layer_h
    )
    .unwrap_or(i32::MAX));
    reg!("draw_fill", |mut c: Caller<'_, State>, color: i32| c
        .data_mut()
        .layer
        .fill(color.cast_unsigned()));
    reg!("draw_pixel", |mut c: Caller<'_, State>,
                        x: i32,
                        y: i32,
                        color: i32| c
        .data_mut()
        .layer
        .pixel(x, y, color.cast_unsigned()));
    reg!("draw_line", |mut c: Caller<'_, State>,
                       x0: i32,
                       y0: i32,
                       x1: i32,
                       y1: i32,
                       color: i32| {
        c.data_mut()
            .layer
            .line(x0, y0, x1, y1, color.cast_unsigned());
    });
    reg!("draw_rect", |mut c: Caller<'_, State>,
                       x: i32,
                       y: i32,
                       w: i32,
                       h: i32,
                       color: i32,
                       filled: i32| {
        c.data_mut()
            .layer
            .rect(x, y, w, h, color.cast_unsigned(), filled != 0);
    });
    reg!("draw_circle", |mut c: Caller<'_, State>,
                         cx: i32,
                         cy: i32,
                         r: i32,
                         color: i32,
                         filled: i32| {
        c.data_mut()
            .layer
            .circle(cx, cy, r, color.cast_unsigned(), filled != 0);
    });
    reg!("draw_text", |mut c: Caller<'_, State>,
                       font_id: i32,
                       x: i32,
                       y: i32,
                       ptr: i32,
                       len: i32,
                       color: i32|
     -> Result<i32, Error> {
        let (mem, st) = memory(&mut c)?;
        let r = range(mem, ptr, len, "draw_text")?;
        let fonts = Rc::clone(&st.fonts);
        let Some(font) = st.font(&fonts, font_id) else {
            return Ok(-1);
        };
        let (n, cells) = font::glyph_cost(font, &mem[r.clone()]);
        st.glyphs += n;
        st.cells += cells;
        let color = color.cast_unsigned();
        Ok(font::draw_text(font, x, y, &mem[r], |px, py| {
            st.layer.set(px, py, color);
        }))
    });
    reg!("text_width", |mut c: Caller<'_, State>,
                        font_id: i32,
                        ptr: i32,
                        len: i32|
     -> Result<i32, Error> {
        let (mem, st) = memory(&mut c)?;
        let r = range(mem, ptr, len, "text_width")?;
        Ok(st
            .font(&st.fonts, font_id)
            .map_or(-1, |font| font::text_width(font, &mem[r])))
    });
    reg!("font_height", |c: Caller<'_, State>, font_id: i32| {
        let st = c.data();
        st.font(&st.fonts, font_id).map_or(-1, |f| f.height)
    });
    reg!("draw_image", |mut c: Caller<'_, State>,
                        ptr: i32,
                        len: i32,
                        frame: i32,
                        x: i32,
                        y: i32|
     -> Result<i32, Error> {
        let (mem, st) = memory(&mut c)?;
        let r = range(mem, ptr, len, "draw_image")?;
        let assets = Rc::clone(&st.assets);
        let Some(asset) = std::str::from_utf8(&mem[r])
            .ok()
            .and_then(|n| assets.get(n))
        else {
            return Ok(-1);
        };
        let Some(frame) = usize::try_from(frame).ok().filter(|f| *f < asset.frames) else {
            return Ok(-2);
        };
        blit(&mut st.layer, asset, frame, x, y);
        Ok(0)
    });
    reg!("config_len", |c: Caller<'_, State>| i32::try_from(
        c.data().config.len()
    )
    .unwrap_or(i32::MAX));
    reg!("config_read", |mut c: Caller<'_, State>,
                         ptr: i32,
                         cap: i32|
     -> Result<i32, Error> {
        // A negative `cap` names no buffer, so `ptr` is not looked at.
        if cap < 0 {
            return Ok(0);
        }
        let (mem, st) = memory(&mut c)?;
        let n = usize::try_from(cap).unwrap_or(0).min(st.config.len());
        // The whole buffer `[ptr, ptr + cap)` must lie in memory, not only the bytes copied.
        let r = range(mem, ptr, cap, "config_read")?;
        let r = r.start..r.start + n;
        mem[r].copy_from_slice(&st.config[..n]);
        Ok(i32::try_from(n).unwrap_or(0))
    });
    reg!("time_unix_ms", |c: Caller<'_, State>| c.data().time_ms);
    reg!("time_utc_offset_s", |c: Caller<'_, State>| c
        .data()
        .offset_s);
    reg!("random_u32", |mut c: Caller<'_, State>| {
        let st = c.data_mut();
        st.rng = abi::xorshift32(st.rng);
        st.rng.cast_signed()
    });
    reg!("layer_content", |mut c: Caller<'_, State>,
                           width: i32,
                           height: i32|
     -> i32 {
        c.data_mut().set_content(width, height)
    });
    reg!("layer_scroll", |mut c: Caller<'_, State>,
                          vx: i32,
                          vy: i32| {
        let st = c.data_mut();
        let (cw, ch, tick) = (st.layer.width, st.layer.height, st.tick);
        st.motion.scroll(vx, vy, cw, ch, tick);
    });
    reg!("layer_fade", |mut c: Caller<'_, State>,
                        level: i32,
                        ticks: i32| {
        let st = c.data_mut();
        let tick = st.tick;
        st.motion.fade(level, ticks, tick);
    });
    reg!("kv_get", |mut c: Caller<'_, State>,
                    key_ptr: i32,
                    key_len: i32,
                    ptr: i32,
                    cap: i32|
     -> Result<i32, Error> {
        let (mem, st) = memory(&mut c)?;
        let k = range(mem, key_ptr, key_len, "kv_get key")?;
        let buf = range(mem, ptr, cap, "kv_get buffer")?;
        let key = mem[k].to_vec();
        if !key_valid(&key) {
            return Ok(-2);
        }
        let Some(value) = st.kv.get(&key) else {
            return Ok(-1);
        };
        let n = value.len().min(buf.len());
        mem[buf.start..buf.start + n].copy_from_slice(&value[..n]);
        Ok(i32::try_from(value.len()).unwrap_or(i32::MAX))
    });
    reg!("kv_set", |mut c: Caller<'_, State>,
                    key_ptr: i32,
                    key_len: i32,
                    ptr: i32,
                    len: i32|
     -> Result<i32, Error> {
        let (mem, st) = memory(&mut c)?;
        let k = range(mem, key_ptr, key_len, "kv_set key")?;
        let v = range(mem, ptr, len, "kv_set value")?;
        Ok(store_set(&mut st.kv, &mem[k], &mem[v]))
    });
    reg!("kv_delete", |mut c: Caller<'_, State>,
                       key_ptr: i32,
                       key_len: i32|
     -> Result<i32, Error> {
        let (mem, st) = memory(&mut c)?;
        let k = range(mem, key_ptr, key_len, "kv_delete key")?;
        let key = &mem[k];
        if !key_valid(key) {
            return Ok(-2);
        }
        Ok(if st.kv.remove(key).is_some() { 0 } else { -1 })
    });
    reg!("log", |mut c: Caller<'_, State>,
                 level: i32,
                 ptr: i32,
                 len: i32|
     -> Result<i32, Error> {
        let (mem, st) = memory(&mut c)?;
        let r = range(mem, ptr, len, "log")?;
        if !(0..=3).contains(&level) {
            return Ok(-2);
        }
        let text = &mem[r];
        if text.len() > abi::LOG_MAX_LINE {
            return Ok(-3);
        }
        let Ok(text) = std::str::from_utf8(text) else {
            return Ok(-3);
        };
        if st.allowance == 0 {
            return Ok(-1);
        }
        st.allowance -= 1;
        let text = text
            .chars()
            .map(|ch| if ch < ' ' || ch == '\u{7f}' { ' ' } else { ch })
            .collect();
        st.lines.push(LogLine {
            tick: st.tick,
            level,
            text,
        });
        Ok(0)
    });
    Ok(names)
}

impl State {
    /// A font by id as this module may use it: fonts 3 and 4 are unknown to a module that states
    /// 0.1, and are not read from their files for it.
    fn font<'a>(&self, fonts: &'a Fonts, id: i32) -> Option<&'a font::Font> {
        if id > 2 && self.minor < 2 {
            return None;
        }
        fonts.get(id)
    }

    /// `layer_content`: 0 and a cleared content, or -1 and no change.
    fn set_content(&mut self, width: i32, height: i32) -> i32 {
        let side =
            |v: i32, min: usize| usize::try_from(v).ok().filter(|v| (min..=4096).contains(v));
        let (Some(w), Some(h)) = (side(width, self.layer_w), side(height, self.layer_h)) else {
            return -1;
        };
        if w * h > 32768.max(self.layer_w * self.layer_h) {
            return -1;
        }
        self.layer = Layer::new(w, h);
        self.motion.reset_scroll(self.tick);
        0
    }
}

fn memory<'a>(c: &'a mut Caller<'_, State>) -> Result<(&'a mut [u8], &'a mut State), Error> {
    let m = c
        .get_export("memory")
        .and_then(Extern::into_memory)
        .ok_or_else(|| trap("the module has no memory"))?;
    Ok(m.data_and_store_mut(c))
}

fn blit(layer: &mut Layer, asset: &Asset, frame: usize, left: i32, top: i32) {
    let base = frame * asset.width * asset.height * 3;
    let (left, top) = (i64::from(left), i64::from(top));
    let to_i64 = |n: usize| i64::try_from(n).unwrap_or(0);
    let (aw, ah) = (to_i64(asset.width), to_i64(asset.height));
    let (lw, lh) = (to_i64(layer.width), to_i64(layer.height));
    for row in (-top).max(0)..ah.min(lh - top) {
        for col in (-left).max(0)..aw.min(lw - left) {
            let at = base
                + (usize::try_from(row).unwrap_or(0) * asset.width
                    + usize::try_from(col).unwrap_or(0))
                    * 3;
            let rgb = &asset.data[at..at + 3];
            layer.set(
                left + col,
                top + row,
                u32::from_be_bytes([rgb[0], rgb[1], rgb[2], 255]),
            );
        }
    }
}

impl Instance {
    /// Loads and instantiates a module and reads its declarations.
    ///
    /// # Errors
    /// The rule of the ABI the module breaks, naming the offending import, export, feature or
    /// versions.
    pub fn new(wasm: &[u8], setup: Setup) -> Result<Instance, LoadError> {
        let (engine, module) = compile(wasm)?;
        let ((memory_pages, memory_max_pages), imports) = check_shape(&module)?;
        let fonts = Rc::new(Fonts::builtin());
        let mut linker = Linker::<State>::new(&engine);
        register(&mut linker).map_err(|e| bad("imports", e.to_string()))?;
        let state = State {
            layer: Layer::new(setup.width, setup.height),
            layer_w: setup.width,
            layer_h: setup.height,
            motion: Motion::default(),
            tick: 0,
            minor: 0,
            glyphs: 0,
            cells: 0,
            config: setup.config,
            assets: setup.assets,
            fonts,
            time_ms: 0,
            offset_s: 0,
            rng: setup.seed,
            kv: setup.store,
            allowance: abi::LOG_ALLOWANCE,
            lines: vec![],
            limits: StoreLimitsBuilder::new()
                .memory_size(usize::try_from(MAX_PAGES * 65536).unwrap_or(0))
                .build(),
        };
        let mut store = Store::new(&engine, state);
        store.limiter(|s| &mut s.limits);
        store
            .set_fuel(setup.fuel)
            .map_err(|e| bad("instantiate", e.to_string()))?;
        let instance = linker
            .instantiate_and_start(&mut store, &module)
            .map_err(|e| bad("instantiate", e.to_string()))?;
        let version = declare(instance, &mut store, setup.fuel, "pn_abi_version")?.cast_unsigned();
        let (major, minor) = (version >> 16, version & 0xFFFF);
        if major != abi::MAJOR || minor > abi::MINOR {
            return Err(bad(
                "abi version",
                format!(
                    "the module is built for ABI {major}.{minor}, this host is ABI {}.{}",
                    abi::MAJOR,
                    abi::MINOR
                ),
            ));
        }
        check_since(&module, minor, version)?;
        store.data_mut().minor = minor;
        let hz = declare(instance, &mut store, setup.fuel, "pn_update_hz")?;
        if !(0..=60).contains(&hz) {
            return Err(bad(
                "declaration",
                format!("pn_update_hz returned {hz}, expected 0 to 60"),
            ));
        }
        let width = declare(instance, &mut store, setup.fuel, "pn_width")?;
        let height = declare(instance, &mut store, setup.fuel, "pn_height")?;
        for (name, v) in [("pn_width", width), ("pn_height", height)] {
            if !(1..=4096).contains(&v) {
                return Err(bad(
                    "declaration",
                    format!("{name} returned {v}, expected 1 to 4096"),
                ));
            }
        }
        let init = instance
            .get_typed_func::<(), ()>(&store, "pn_init")
            .map_err(|e| bad("exports", e.to_string()))?;
        let update = instance
            .get_typed_func::<i64, ()>(&store, "pn_update")
            .map_err(|e| bad("exports", e.to_string()))?;
        Ok(Instance {
            store,
            init,
            update,
            info: Info {
                abi_version: version,
                update_hz: hz.cast_unsigned(),
                width: width.cast_unsigned(),
                height: height.cast_unsigned(),
                imports,
                memory_pages,
                memory_max_pages,
            },
            fuel: setup.fuel,
            cost: CallCost::default(),
        })
    }

    /// The layer's content, which is the layer in a module that never calls `layer_content`.
    #[must_use]
    pub fn layer(&self) -> &Layer {
        &self.store.data().layer
    }

    /// What the compositor shows of the layer at `tick`: its window onto the content at the
    /// scrolled position, and its level, 0 to 255.
    #[must_use]
    pub fn view(&self, tick: u64) -> (Layer, u32) {
        let st = self.store.data();
        let at = st.motion.position(st.layer.width, st.layer.height, tick);
        (
            motion::window(&st.layer, st.layer_w, st.layer_h, at),
            st.motion.level(tick),
        )
    }

    /// The start of `tick`, before its updates: an allowance below 16 gains 1 at each multiple
    /// of 60 after tick 0 (AC-8 of spec 374). Call it for every placement at every tick.
    pub fn begin_tick(&mut self, tick: u64) {
        let st = self.store.data_mut();
        if tick > 0 && tick.is_multiple_of(60) && st.allowance < abi::LOG_ALLOWANCE {
            st.allowance += 1;
        }
    }

    /// The lines taken since the last call of this method.
    pub fn take_log(&mut self) -> Vec<LogLine> {
        std::mem::take(&mut self.store.data_mut().lines)
    }

    /// The placement's store as it is now.
    #[must_use]
    pub fn store(&self) -> &KvStore {
        &self.store.data().kv
    }

    /// What the last call of an export used: fuel, glyphs drawn and their cell pixels.
    #[must_use]
    pub fn last_call(&self) -> CallCost {
        self.cost
    }

    fn call<P: wasmi::WasmParams>(
        &mut self,
        f: TypedFunc<P, ()>,
        p: P,
        time_ms: i64,
        offset_s: i32,
        tick: u64,
    ) -> Result<(), String> {
        let st = self.store.data_mut();
        st.time_ms = time_ms;
        st.offset_s = offset_s;
        st.tick = tick;
        st.glyphs = 0;
        st.cells = 0;
        self.store.set_fuel(self.fuel).map_err(|e| e.to_string())?;
        let result = f.call(&mut self.store, p).map_err(|e| e.to_string());
        let left = self.store.get_fuel().unwrap_or(0);
        let st = self.store.data();
        self.cost = CallCost {
            fuel: self.fuel.saturating_sub(left),
            glyphs: st.glyphs,
            cells: st.cells,
        };
        result
    }

    /// Calls `pn_init` with the clock fixed at `time_ms`.
    ///
    /// # Errors
    /// The trap or fuel overrun, as text.
    pub fn init(&mut self, time_ms: i64, offset_s: i32) -> Result<(), String> {
        let f = self.init;
        self.call(f, (), time_ms, offset_s, 0)
    }

    /// Calls `pn_update(tick)` with the clock fixed at `time_ms`.
    ///
    /// # Errors
    /// The trap or fuel overrun, as text.
    pub fn update(&mut self, tick: u64, time_ms: i64, offset_s: i32) -> Result<(), String> {
        let f = self.update;
        self.call(f, tick.cast_signed(), time_ms, offset_s, tick)
    }
}
