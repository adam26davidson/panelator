//! Scenes: parsing, running (the stepping rules) and composition (the document's "Stepping and
//! composition" and "The conformance profile").

use std::collections::BTreeMap;
use std::fmt;
use std::path::Path;
use std::rc::Rc;

use serde::Deserialize;
use serde::de::{Deserializer, Error as _, SeqAccess, Visitor};

use crate::abi;
use crate::abi::update_due;
use crate::config;
use crate::frame::Frame;
use crate::host::{Asset, Assets, Instance, KvStore, LogLine, Setup};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct PanelDef {
    width: usize,
    height: usize,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct AssetDef {
    name: String,
    file: String,
    #[serde(deserialize_with = "asset_size_field")]
    width: u64,
    #[serde(deserialize_with = "asset_size_field")]
    height: u64,
    #[serde(deserialize_with = "asset_size_field")]
    frames: u64,
}

/// Preserve integers that fit u64; hold larger parser-provided numbers above every asset bound.
/// Smaller floats still get the parser's u64 type error, including `4096.0` and `1e3`.
fn asset_size_field<'de, D: Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
    struct Size;
    impl Visitor<'_> for Size {
        type Value = u64;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("u64")
        }

        fn visit_u64<E: serde::de::Error>(self, value: u64) -> Result<u64, E> {
            Ok(value)
        }

        fn visit_f64<E: serde::de::Error>(self, value: f64) -> Result<u64, E> {
            // 2^64 is exactly representable. No float-to-integer conversion or product is needed.
            if value.is_finite() && value >= 18_446_744_073_709_551_616.0 {
                Ok(u64::MAX)
            } else {
                Err(E::invalid_type(serde::de::Unexpected::Float(value), &self))
            }
        }
    }
    d.deserialize_u64(Size)
}

/// The largest width or height of an asset (the document's "Assets").
const MAX_ASSET_SIDE: u64 = 4096;
/// The largest length of an asset, `width * height * frames * 3` bytes.
const MAX_ASSET_BYTES: u64 = 2_147_483_647;

/// The width, height and frame count of `assets[i]`, inside the document's bounds. No product of
/// the three is taken before they hold.
fn asset_size(i: usize, a: &AssetDef) -> Result<(usize, usize, usize), String> {
    let side = 1..=MAX_ASSET_SIDE;
    if !side.contains(&a.width) || !side.contains(&a.height) {
        return Err(format!(
            "assets[{i}]: width and height are 1 to {MAX_ASSET_SIDE}"
        ));
    }
    if a.frames == 0 {
        return Err(format!("assets[{i}].frames: must be at least 1"));
    }
    if a.frames > MAX_ASSET_BYTES / (a.width * a.height * 3) {
        return Err(format!(
            "assets[{i}]: width x height x frames x 3 is over {MAX_ASSET_BYTES} bytes"
        ));
    }
    let to_usize = |n: u64| usize::try_from(n).map_err(|e| format!("assets[{i}]: {e}"));
    Ok((to_usize(a.width)?, to_usize(a.height)?, to_usize(a.frames)?))
}

/// One placement of a scene.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Placement {
    /// The module's name (`<name>.wasm` in the modules directory).
    pub module: String,
    /// Left edge on the panel.
    pub x: i32,
    /// Top edge on the panel.
    pub y: i32,
    /// Layer width.
    pub width: usize,
    /// Layer height.
    pub height: usize,
    /// Stacking order.
    pub z: i32,
    /// Layer opacity, 0 to 255.
    pub opacity: u32,
    /// The config document.
    #[serde(deserialize_with = "config_field")]
    pub config: serde_json::Map<String, serde_json::Value>,
    /// The xorshift32 seed.
    pub seed: u32,
    /// The `store` member as written: required in a scene of `abi` `"0.3"`, unknown before.
    #[serde(default, deserialize_with = "store_field")]
    store: Option<serde_json::Value>,
    /// What the placement's store holds when `pn_init` is called (empty before 0.3).
    #[serde(skip)]
    pub initial_store: KvStore,
}

/// Preserve presence even for JSON null: an earlier ABI rejects the field regardless of its
/// value, while 0.3 must report that null is not an object, not that the field is absent.
fn store_field<'de, D: Deserializer<'de>>(d: D) -> Result<Option<serde_json::Value>, D::Error> {
    serde_json::Value::deserialize(d).map(Some)
}

/// The store a scene's `store` member gives, or the message that names what is wrong with it.
fn parse_store(v: &serde_json::Value) -> Result<KvStore, String> {
    let serde_json::Value::Object(map) = v else {
        return Err("store: must be an object".into());
    };
    let mut store = KvStore::new();
    for (k, v) in map {
        let Some(text) = v.as_str() else {
            return Err(format!("store: the member {k:?} is not a string"));
        };
        if !crate::host::key_valid(k.as_bytes()) {
            return Err(format!("store: the key {k:?} is not valid (AC-2)"));
        }
        if text.len() > abi::KV_MAX_VALUE {
            return Err(format!(
                "store: the value of {k:?} is {} bytes, the cap is {}",
                text.len(),
                abi::KV_MAX_VALUE
            ));
        }
        store.insert(k.as_bytes().to_vec(), text.as_bytes().to_vec());
    }
    if store.len() > abi::KV_MAX_ENTRIES {
        return Err(format!(
            "store: {} entries, the cap is {}",
            store.len(),
            abi::KV_MAX_ENTRIES
        ));
    }
    let bytes = crate::host::store_bytes(&store);
    if bytes > abi::KV_MAX_BYTES {
        return Err(format!(
            "store: {bytes} bytes, the cap is {}",
            abi::KV_MAX_BYTES
        ));
    }
    Ok(store)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct SceneFile {
    abi: String,
    panel: PanelDef,
    start_unix_ms: i64,
    utc_offset_s: i32,
    ticks: Vec<u64>,
    #[serde(deserialize_with = "asset_list")]
    assets: Vec<AssetDef>,
    #[serde(deserialize_with = "placement_list")]
    placements: Vec<Placement>,
}

/// What marks an error of a placement's `config`, for [`placement_list`] to name the field.
const CONFIG_FAULT: &str = "config: ";

/// A config the parser refuses (a number outside a double's range, an unpaired surrogate) fails
/// with a line and column only, so the error is marked here.
fn config_field<'de, D: Deserializer<'de>>(
    d: D,
) -> Result<serde_json::Map<String, serde_json::Value>, D::Error> {
    config::deserialize_bounded(d).map_err(|e| D::Error::custom(format!("{CONFIG_FAULT}{e}")))
}

/// The assets, each parser error naming the element before any asset files are opened.
fn asset_list<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<AssetDef>, D::Error> {
    struct List;
    impl<'de> Visitor<'de> for List {
        type Value = Vec<AssetDef>;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a list of assets")
        }

        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
            let mut list = vec![];
            loop {
                let i = list.len();
                match seq.next_element() {
                    Ok(Some(a)) => list.push(a),
                    Ok(None) => return Ok(list),
                    Err(e) => return Err(A::Error::custom(format!("assets[{i}]: {e}"))),
                }
            }
        }
    }
    d.deserialize_seq(List)
}

/// The placements, each error naming `placements[i]` or `placements[i].config`.
fn placement_list<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<Placement>, D::Error> {
    struct List;
    impl<'de> Visitor<'de> for List {
        type Value = Vec<Placement>;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a list of placements")
        }

        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
            let mut list = vec![];
            loop {
                let i = list.len();
                match seq.next_element() {
                    Ok(Some(p)) => list.push(p),
                    Ok(None) => return Ok(list),
                    Err(e) => {
                        let e = e.to_string();
                        return Err(A::Error::custom(match e.strip_prefix(CONFIG_FAULT) {
                            Some(rest) => format!("placements[{i}].config: {rest}"),
                            None => format!("placements[{i}]: {e}"),
                        }));
                    }
                }
            }
        }
    }
    d.deserialize_seq(List)
}

/// A parsed scene with its assets read.
#[derive(Debug)]
pub struct Scene {
    /// The lowest ABI version a host needs to run the scene, `0.1`, `0.2` or `0.3`.
    pub abi: String,
    /// The scene's name (its file name without `.json`).
    pub name: String,
    /// Panel width.
    pub width: usize,
    /// Panel height.
    pub height: usize,
    /// The clock at tick 0, Unix milliseconds.
    pub start_unix_ms: i64,
    /// The timezone offset in seconds east of UTC.
    pub utc_offset_s: i32,
    /// The ticks to capture, ascending.
    pub ticks: Vec<u64>,
    /// The assets by name.
    pub assets: Rc<Assets>,
    /// The placements in scene order.
    pub placements: Vec<Placement>,
}

impl Scene {
    /// Reads a scene file; its assets are read from `../assets/` beside the scenes directory.
    ///
    /// # Errors
    /// A message naming the file and the problem (an unknown or missing field by its name).
    pub fn load(path: &Path) -> Result<Scene, String> {
        let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let name = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("scene")
            .to_string();
        let assets_dir = path
            .parent()
            .map_or_else(|| "assets".into(), |p| p.join("../assets"));
        Scene::from_json(&name, &text, &assets_dir).map_err(|e| format!("{}: {e}", path.display()))
    }

    /// Parses a scene from its JSON text.
    ///
    /// # Errors
    /// A message naming the field at fault.
    pub fn from_json(name: &str, text: &str, assets_dir: &Path) -> Result<Scene, String> {
        let mut s: SceneFile = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if !["0.1", "0.2", "0.3"].contains(&s.abi.as_str()) {
            return Err(format!(
                "abi: the scene is for ABI {}, this host runs 0.3",
                s.abi
            ));
        }
        if !(1..=16384).contains(&s.panel.width) || !(1..=16384).contains(&s.panel.height) {
            return Err("panel: width and height are 1 to 16384".into());
        }
        if s.ticks.is_empty() || s.ticks.windows(2).any(|w| w[0] >= w[1]) {
            return Err("ticks: a non-empty ascending list".into());
        }
        for (i, p) in s.placements.iter_mut().enumerate() {
            match (&p.store, s.abi == "0.3") {
                (Some(_), false) => {
                    return Err(format!("placements[{i}].store: unknown field `store`"));
                }
                (None, true) => {
                    return Err(format!(
                        "placements[{i}].store: missing field `store`, a scene of abi 0.3 has one"
                    ));
                }
                (Some(v), true) => {
                    p.initial_store = parse_store(v).map_err(|e| format!("placements[{i}].{e}"))?;
                }
                (None, false) => {}
            }
            if p.opacity > 255 {
                return Err(format!(
                    "placements[{i}].opacity: {} is not 0 to 255",
                    p.opacity
                ));
            }
            if p.seed == 0 {
                return Err(format!("placements[{i}].seed: must not be 0"));
            }
            if !(1..=4096).contains(&p.width) || !(1..=4096).contains(&p.height) {
                return Err(format!("placements[{i}]: width and height are 1 to 4096"));
            }
            config::canonical(&p.config).map_err(|e| format!("placements[{i}].config: {e}"))?;
        }
        let mut assets = Assets::new();
        for (i, a) in s.assets.iter().enumerate() {
            let (width, height, frames) = asset_size(i, a)?;
            let data = std::fs::read(assets_dir.join(&a.file))
                .map_err(|e| format!("assets: {}: {e}", a.file))?;
            let length = width * height * frames * 3;
            if data.len() != length {
                return Err(format!(
                    "assets: {} is {} bytes, width {width} x height {height} x frames {frames} x 3 is {length}",
                    a.file,
                    data.len(),
                ));
            }
            assets.insert(
                a.name.clone(),
                Asset {
                    width,
                    height,
                    frames,
                    data,
                },
            );
        }
        Ok(Scene {
            abi: s.abi,
            name: name.to_string(),
            width: s.panel.width,
            height: s.panel.height,
            start_unix_ms: s.start_unix_ms,
            utc_offset_s: s.utc_offset_s,
            ticks: s.ticks,
            assets: Rc::new(assets),
            placements: s.placements,
        })
    }
}

/// A run ended in an error.
#[derive(Debug, Clone)]
pub struct RunError {
    /// The placement's index in the scene.
    pub placement: usize,
    /// Its module's name.
    pub module: String,
    /// The export that was being called, or `load`.
    pub export: String,
    /// The tick.
    pub tick: u64,
    /// What went wrong.
    pub message: String,
}

impl fmt::Display for RunError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "placement {} ({}): {} at tick {}: {}",
            self.placement, self.module, self.export, self.tick, self.message
        )
    }
}

impl std::error::Error for RunError {}

/// One call of `pn_init` or `pn_update` of a run, with what it used.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CallRecord {
    /// The placement's index in the scene.
    pub placement: usize,
    /// `None` for `pn_init`, else the tick of the update.
    pub tick: Option<u64>,
    /// Fuel, glyphs and glyph cell pixels of the call.
    pub cost: crate::host::CallCost,
}

/// The frames captured before a run ended, and the error that ended it, if any.
#[derive(Debug)]
pub struct Run {
    /// The captured frames by tick; none for the tick of an error or later.
    pub frames: Vec<(u64, Frame)>,
    /// The error, naming placement, export and tick.
    pub error: Option<RunError>,
    /// Every call of `pn_init` and `pn_update`, in the order made.
    pub calls: Vec<CallRecord>,
    /// Each placement's store when the run ended, including changes made before a trap or
    /// overrun. Empty if loading failed before the run started.
    pub stores: Vec<KvStore>,
    /// The log: the lines the host took, in order, with the placement's index.
    pub log: Vec<(usize, LogLine)>,
}

/// The clock of the conformance profile at `tick`.
#[must_use]
pub fn time_at(start_unix_ms: i64, tick: u64) -> i64 {
    start_unix_ms + i64::try_from(u128::from(tick) * 1000 / 60).unwrap_or(i64::MAX)
}

/// Composes layers (already in order) onto a black frame.
#[must_use]
pub fn compose(
    width: usize,
    height: usize,
    layers: &[(&crate::raster::Layer, i32, i32, u32)],
) -> Frame {
    let mut frame = Frame::black(width, height);
    for &(layer, ox, oy, opacity) in layers {
        for ly in 0..layer.height {
            let Some(py) = usize::try_from(i64::from(oy) + i64::try_from(ly).unwrap_or(i64::MAX))
                .ok()
                .filter(|y| *y < height)
            else {
                continue;
            };
            for lx in 0..layer.width {
                let Some(px) =
                    usize::try_from(i64::from(ox) + i64::try_from(lx).unwrap_or(i64::MAX))
                        .ok()
                        .filter(|x| *x < width)
                else {
                    continue;
                };
                let pixel = layer.pixels[ly * layer.width + lx];
                let alpha = ((pixel & 0xFF) * opacity + 127) / 255;
                let at = (py * width + px) * 3;
                for (channel, shift) in [24, 16, 8].into_iter().enumerate() {
                    let src = (pixel >> shift) & 0xFF;
                    let dst = u32::from(frame.rgb[at + channel]);
                    let out = (src * alpha + dst * (255 - alpha) + 127) / 255;
                    frame.rgb[at + channel] = u8::try_from(out).unwrap_or(255);
                }
            }
        }
    }
    frame
}

/// Runs a scene: loads each module with `load`, initialises, steps through the ticks and captures
/// the frames. `fuel` is the limit of one call to an export.
pub fn run(scene: &Scene, load: &mut dyn FnMut(&str) -> Result<Vec<u8>, String>, fuel: u64) -> Run {
    run_from(scene, load, fuel, None)
}

#[allow(
    clippy::too_many_lines,
    reason = "loading, initialising and stepping are one run, as in `run` of spec 107"
)]
/// Like [`run`], starting each placement from `stores[i]` when given (the suite's restart: the
/// stores an earlier run handed back), else from the scene's `store`.
pub fn run_from(
    scene: &Scene,
    load: &mut dyn FnMut(&str) -> Result<Vec<u8>, String>,
    fuel: u64,
    stores: Option<Vec<KvStore>>,
) -> Run {
    let mut run = Run {
        frames: vec![],
        error: None,
        calls: vec![],
        stores: vec![],
        log: vec![],
    };
    let mut stores = stores.map(Vec::into_iter);
    let err = |placement: usize, export: &str, tick: u64, message: String| RunError {
        placement,
        module: scene.placements[placement].module.clone(),
        export: export.to_string(),
        tick,
        message,
    };
    // Every config before the first load, so that a refused scene calls no widget.
    let mut configs = vec![];
    for (i, p) in scene.placements.iter().enumerate() {
        match config::canonical(&p.config) {
            Ok(config) => configs.push(config),
            Err(e) => {
                let message = format!("placements[{i}].config: {e}");
                run.error = Some(err(i, "load", 0, message));
                return run;
            }
        }
    }
    let mut instances = vec![];
    for (i, (p, config)) in scene.placements.iter().zip(configs).enumerate() {
        let setup = Setup {
            width: p.width,
            height: p.height,
            config,
            seed: p.seed,
            assets: Rc::clone(&scene.assets),
            fuel,
            store: stores
                .as_mut()
                .and_then(Iterator::next)
                .unwrap_or_else(|| p.initial_store.clone()),
        };
        let loaded = load(&p.module)
            .and_then(|bytes| Instance::new(&bytes, setup).map_err(|e| e.to_string()));
        match loaded {
            Ok(inst) => instances.push(inst),
            Err(m) => {
                run.error = Some(err(i, "load", 0, m));
                return run;
            }
        }
    }
    let mut order: Vec<usize> = (0..instances.len()).collect();
    order.sort_by_key(|&i| scene.placements[i].z);
    for (i, inst) in instances.iter_mut().enumerate() {
        let result = inst.init(time_at(scene.start_unix_ms, 0), scene.utc_offset_s);
        run.calls.push(CallRecord {
            placement: i,
            tick: None,
            cost: inst.last_call(),
        });
        run.log.extend(inst.take_log().into_iter().map(|l| (i, l)));
        if let Err(m) = result {
            run.error = Some(err(i, "pn_init", 0, m));
            run.stores = instances.iter().map(|inst| inst.store().clone()).collect();
            return run;
        }
    }
    let last = scene.ticks.last().copied().unwrap_or(0);
    for tick in 0..=last {
        for inst in &mut instances {
            inst.begin_tick(tick);
        }
        for &i in &order {
            if update_due(instances[i].info.update_hz, tick) {
                let result = instances[i].update(
                    tick,
                    time_at(scene.start_unix_ms, tick),
                    scene.utc_offset_s,
                );
                run.calls.push(CallRecord {
                    placement: i,
                    tick: Some(tick),
                    cost: instances[i].last_call(),
                });
                run.log
                    .extend(instances[i].take_log().into_iter().map(|l| (i, l)));
                if let Err(m) = result {
                    run.error = Some(err(i, "pn_update", tick, m));
                    run.stores = instances.iter().map(|inst| inst.store().clone()).collect();
                    return run;
                }
            }
        }
        if scene.ticks.binary_search(&tick).is_ok() {
            // The window and the level of this tick, whether or not an update was due.
            let views: Vec<_> = order.iter().map(|&i| instances[i].view(tick)).collect();
            let layers: Vec<_> = order
                .iter()
                .zip(&views)
                .map(|(&i, (layer, level))| {
                    let p = &scene.placements[i];
                    (layer, p.x, p.y, (p.opacity * level + 127) / 255)
                })
                .collect();
            run.frames
                .push((tick, compose(scene.width, scene.height, &layers)));
        }
    }
    run.stores = instances.iter().map(|i| i.store().clone()).collect();
    run
}

/// `log.json`: the lines a scene of `abi` `"0.3"` logged.
#[derive(Debug, serde::Serialize, Deserialize, PartialEq, Eq)]
pub struct LogJson {
    /// The scene's name.
    pub scene: String,
    /// The lines, in the order the host took them.
    pub lines: Vec<LogEntry>,
}

/// One entry of `log.json`.
#[derive(Debug, serde::Serialize, Deserialize, PartialEq, Eq)]
pub struct LogEntry {
    /// The tick; 0 for `pn_init`.
    pub tick: u64,
    /// The placement's index in the scene.
    pub placement: usize,
    /// `debug`, `info`, `warn` or `error`.
    pub level: String,
    /// The text.
    pub text: String,
}

impl LogJson {
    /// The `log.json` of a run.
    #[must_use]
    pub fn of(scene: &Scene, log: &[(usize, LogLine)]) -> LogJson {
        LogJson {
            scene: scene.name.clone(),
            lines: log
                .iter()
                .map(|(p, l)| LogEntry {
                    tick: l.tick,
                    placement: *p,
                    level: crate::host::level_name(l.level).to_string(),
                    text: l.text.clone(),
                })
                .collect(),
        }
    }
}

/// `frames.json`: the scene's name, the panel size and the hash of each captured frame.
#[derive(Debug, serde::Serialize, Deserialize, PartialEq, Eq)]
pub struct FramesJson {
    /// The scene's name.
    pub scene: String,
    /// The panel's size.
    pub panel: BTreeMap<String, usize>,
    /// Per captured tick, the SHA-256 in hex of the frame's raw RGB bytes.
    pub frames: Vec<FrameHash>,
}

/// One entry of `frames.json`.
#[derive(Debug, serde::Serialize, Deserialize, PartialEq, Eq)]
pub struct FrameHash {
    /// The tick.
    pub tick: u64,
    /// The hash.
    pub sha256: String,
}

impl FramesJson {
    /// The `frames.json` of a run's frames.
    #[must_use]
    pub fn of(scene: &Scene, frames: &[(u64, Frame)]) -> FramesJson {
        FramesJson {
            scene: scene.name.clone(),
            panel: BTreeMap::from([
                ("height".to_string(), scene.height),
                ("width".to_string(), scene.width),
            ]),
            frames: frames
                .iter()
                .map(|(tick, f)| FrameHash {
                    tick: *tick,
                    sha256: f.sha256(),
                })
                .collect(),
        }
    }
}
