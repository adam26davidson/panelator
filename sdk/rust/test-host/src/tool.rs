//! The commands of `panelator-test-host` as library functions: `run`, `check`, `cost` and
//! `inspect`.

use std::path::Path;

use crate::frame::Frame;
use crate::host::{Instance, Setup};
use crate::scene::{FramesJson, Run, Scene, run};

/// A loader that reads `<dir>/<name>.wasm`.
pub fn dir_loader(dir: &Path) -> impl FnMut(&str) -> Result<Vec<u8>, String> {
    let dir = dir.to_path_buf();
    move |name| {
        let path = dir.join(format!("{name}.wasm"));
        std::fs::read(&path).map_err(|e| {
            format!(
                "{}: {e} (build the modules with sdk/rust/build-widgets.sh)",
                path.display()
            )
        })
    }
}

/// Writes `tick-<n>.png` for each frame and `frames.json` into `dir`.
///
/// # Errors
/// An I/O error as text.
pub fn write_frames(dir: &Path, scene: &Scene, frames: &[(u64, Frame)]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    for (tick, frame) in frames {
        frame.write_png(&dir.join(format!("tick-{tick}.png")))?;
    }
    let json =
        serde_json::to_string_pretty(&FramesJson::of(scene, frames)).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("frames.json"), json + "\n")
        .map_err(|e| format!("{}: {e}", dir.display()))
}

/// `run`: runs the scene and writes its frames. The frames before an error are written; none for
/// the tick of the error or later.
///
/// # Errors
/// The scene, I/O or run error as text.
pub fn run_to_dir(scene_path: &Path, modules: &Path, out: &Path, fuel: u64) -> Result<(), String> {
    let scene = Scene::load(scene_path)?;
    let Run { frames, error, .. } = run(&scene, &mut dir_loader(modules), fuel);
    write_frames(out, &scene, &frames)?;
    error.map_or(Ok(()), |e| Err(e.to_string()))
}

/// What `check` found.
#[derive(Debug)]
pub struct Check {
    /// Whether every captured frame equals its golden frame.
    pub ok: bool,
    /// The report: empty when `ok`, else the first difference.
    pub report: String,
}

fn hex(p: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", p[0], p[1], p[2])
}

/// Compares a run's frames with the golden frames in `golden` (`tick-<n>.png`).
#[must_use]
pub fn compare(frames: &[(u64, Frame)], golden: &Path) -> Check {
    for (tick, frame) in frames {
        let path = golden.join(format!("tick-{tick}.png"));
        let want = match Frame::read_png(&path) {
            Ok(f) => f,
            Err(e) => {
                return Check {
                    ok: false,
                    report: format!("tick {tick}: no golden frame: {e}"),
                };
            }
        };
        if let Some((x, y, got, expected)) = frame.first_difference(&want) {
            let size = if frame.width == want.width && frame.height == want.height {
                String::new()
            } else {
                format!(
                    " (sizes differ: {}x{} against golden {}x{})",
                    frame.width, frame.height, want.width, want.height
                )
            };
            return Check {
                ok: false,
                report: format!(
                    "tick {tick}: first difference at ({x}, {y}): got {}, golden {}{size}",
                    hex(got),
                    hex(expected)
                ),
            };
        }
    }
    Check {
        ok: true,
        report: String::new(),
    }
}

/// `check`: runs the scene and compares every captured frame with the golden frames. Given
/// `actual`, writes the frames produced there.
///
/// # Errors
/// The scene or I/O error as text; a run error is a failed check, reported in the result.
pub fn check(
    scene_path: &Path,
    modules: &Path,
    golden: &Path,
    actual: Option<&Path>,
    fuel: u64,
) -> Result<Check, String> {
    let scene = Scene::load(scene_path)?;
    let Run { frames, error, .. } = run(&scene, &mut dir_loader(modules), fuel);
    if let Some(dir) = actual {
        write_frames(dir, &scene, &frames)?;
    }
    if let Some(e) = error {
        return Ok(Check {
            ok: false,
            report: format!("run failed: {e}"),
        });
    }
    Ok(compare(&frames, golden))
}

/// The cost of a placement over a run, from `cost`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlacementCost {
    /// The placement's index in the scene.
    pub placement: usize,
    /// The module's name.
    pub module: String,
    /// Calls of `pn_update`.
    pub updates: u64,
    /// The largest fuel of one call of `pn_init` or `pn_update`.
    pub max_fuel: u64,
    /// The largest number of glyphs drawn by one call.
    pub max_glyphs: u64,
    /// The largest number of glyph cell pixels drawn by one call.
    pub max_cells: u64,
    /// The glyphs drawn by `pn_init`.
    pub init_glyphs: u64,
    /// The glyphs drawn by all calls of `pn_update`.
    pub update_glyphs: u64,
}

impl std::fmt::Display for PlacementCost {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "placement {} ({}): pn_update calls {}, max fuel {}, max glyphs {}, max cell pixels {}, \
             glyphs in pn_init {}, glyphs after pn_init {}",
            self.placement,
            self.module,
            self.updates,
            self.max_fuel,
            self.max_glyphs,
            self.max_cells,
            self.init_glyphs,
            self.update_glyphs
        )
    }
}

/// The cost of each placement of a run, in scene order.
#[must_use]
pub fn placement_costs(scene: &Scene, run: &Run) -> Vec<PlacementCost> {
    let mut out: Vec<PlacementCost> = scene
        .placements
        .iter()
        .enumerate()
        .map(|(placement, p)| PlacementCost {
            placement,
            module: p.module.clone(),
            updates: 0,
            max_fuel: 0,
            max_glyphs: 0,
            max_cells: 0,
            init_glyphs: 0,
            update_glyphs: 0,
        })
        .collect();
    for c in &run.calls {
        let o = &mut out[c.placement];
        o.max_fuel = o.max_fuel.max(c.cost.fuel);
        o.max_glyphs = o.max_glyphs.max(c.cost.glyphs);
        o.max_cells = o.max_cells.max(c.cost.cells);
        if c.tick.is_some() {
            o.updates += 1;
            o.update_glyphs += c.cost.glyphs;
        } else {
            o.init_glyphs += c.cost.glyphs;
        }
    }
    out
}

/// `cost`: runs the scene and reports, for each placement, its calls of `pn_update` and the largest
/// fuel, glyphs and glyph cell pixels of one call.
///
/// # Errors
/// The scene or run error as text.
pub fn cost(scene_path: &Path, modules: &Path, fuel: u64) -> Result<Vec<PlacementCost>, String> {
    let scene = Scene::load(scene_path)?;
    let r = run(&scene, &mut dir_loader(modules), fuel);
    if let Some(e) = &r.error {
        return Err(e.to_string());
    }
    Ok(placement_costs(&scene, &r))
}

/// `inspect`: a module's declarations, imports and memory limits, or the load error.
#[must_use]
pub fn inspect(wasm: &[u8]) -> String {
    match Instance::new(wasm, Setup::minimal()) {
        Ok(i) => {
            let i = i.info;
            format!(
                "abi version: {}.{}\nupdate rate: {} Hz\nsize: {} x {}\nmemory: initial {} page(s), maximum {} page(s) of 64 KiB\nimports:\n{}\n",
                i.abi_version >> 16,
                i.abi_version & 0xFFFF,
                i.update_hz,
                i.width,
                i.height,
                i.memory_pages,
                i.memory_max_pages,
                i.imports
                    .iter()
                    .map(|s| format!("  {s}"))
                    .collect::<Vec<_>>()
                    .join("\n")
            )
        }
        Err(e) => format!("load error: {e}\n"),
    }
}

/// `manifest`: whether a module and its manifest agree (spec 216 AC-10). Reads only the
/// manifest's `abi`, `update_hz` and `size.default`, and does not validate the manifest. Returns
/// one line for each field that differs, naming it with the manifest's value and the module's;
/// empty when they agree. An error when the manifest is not JSON or the module does not load.
///
/// # Errors
/// When the manifest is not JSON or the module does not load.
pub fn manifest_check(manifest: &[u8], wasm: &[u8]) -> Result<Vec<String>, String> {
    let m: serde_json::Value =
        serde_json::from_slice(manifest).map_err(|e| format!("manifest: {e}"))?;
    let i = Instance::new(wasm, Setup::minimal())
        .map_err(|e| format!("load error: {e}"))?
        .info;
    let show = |v: &serde_json::Value| {
        if v.is_null() {
            "absent".to_string()
        } else {
            v.to_string()
        }
    };
    let mut diffs = vec![];
    let abi = format!("{}.{}", i.abi_version >> 16, i.abi_version & 0xFFFF);
    if m["abi"].as_str() != Some(abi.as_str()) {
        diffs.push(format!(
            "abi: manifest {}, module \"{abi}\"",
            show(&m["abi"])
        ));
    }
    if m["update_hz"].as_i64() != Some(i64::from(i.update_hz)) {
        diffs.push(format!(
            "update_hz: manifest {}, module {}",
            show(&m["update_hz"]),
            i.update_hz
        ));
    }
    let d = &m["size"]["default"];
    if d["width"].as_i64() != Some(i64::from(i.width))
        || d["height"].as_i64() != Some(i64::from(i.height))
    {
        diffs.push(format!(
            "size.default: manifest {} by {}, module {} by {}",
            show(&d["width"]),
            show(&d["height"]),
            i.width,
            i.height
        ));
    }
    Ok(diffs)
}
