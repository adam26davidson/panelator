//! The catalogue (spec 217 AC-15): the widget manifests loaded at start, and the check of a screen
//! against them (AC-16).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use panelator_wire::{
    ImageAsset, Panel, Problem, ScreenConfig, WidgetManifest, check_placement_size,
};
use serde_json::Value;

/// A widget's namespace, name and version.
type Key = (String, String, String);

struct Entry {
    manifest: WidgetManifest,
    config: jsonschema::Validator,
    /// The image properties of its `config_schema` (spec 349 AC-14).
    images: Vec<String>,
}

/// An image a placement's config names.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImageRef {
    /// The placement's index.
    pub placement: usize,
    /// The property of its config.
    pub property: String,
    /// The reference.
    pub reference: ImageAsset,
}

impl ImageRef {
    /// The JSON Pointer of the property in a screen write.
    #[must_use]
    pub fn pointer(&self) -> String {
        pointer(self.placement, &self.property)
    }
}

fn pointer(placement: usize, property: &str) -> String {
    let token = property.replace('~', "~0").replace('/', "~1");
    format!("/config/placements/{placement}/config/{token}")
}

/// The top-level properties of `schema` whose picker is `image-asset`; none deeper counts.
fn image_properties(schema: &Value) -> Vec<String> {
    schema
        .get("properties")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, p)| p.get("x-picker").and_then(Value::as_str) == Some("image-asset"))
        .map(|(name, _)| name.clone())
        .collect()
}

/// The reference a config value is, if it is one.
fn image_asset(value: &Value) -> Option<ImageAsset> {
    let reference: ImageAsset = serde_json::from_value(value.clone()).ok()?;
    // A struct would also read from an array.
    (value.is_object() && reference.validate().is_ok()).then_some(reference)
}

/// The manifests the backend loaded at start; it never changes while the process runs.
#[derive(Default)]
pub struct Catalogue {
    entries: BTreeMap<Key, Entry>,
}

/// Why the catalogue could not be loaded: names the file.
#[derive(Debug)]
pub struct CatalogueError(pub String);

impl std::fmt::Display for CatalogueError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

fn manifest_files(dir: &Path) -> Result<Vec<PathBuf>, CatalogueError> {
    let fail = |e: std::io::Error| CatalogueError(format!("{}: {e}", dir.display()));
    let mut files = Vec::new();
    let top = dir.join("manifest.json");
    if top.is_file() {
        files.push(top);
    }
    for entry in std::fs::read_dir(dir).map_err(fail)? {
        let path = entry.map_err(fail)?.path();
        if path.is_dir() {
            let file = path.join("manifest.json");
            if file.is_file() {
                files.push(file);
            }
        }
    }
    files.sort();
    Ok(files)
}

impl Catalogue {
    /// Reads every `manifest.json` in `dir` or in a directory directly under it.
    ///
    /// # Errors
    /// The first file that cannot be read, parsed or validated, whose `config_schema` does not
    /// compile as draft 2020-12 on its own, or which repeats another's namespace, name and version.
    pub fn load(dir: &Path) -> Result<Self, CatalogueError> {
        let mut entries = BTreeMap::new();
        for file in manifest_files(dir)? {
            let named = |what: String| CatalogueError(format!("{}: {what}", file.display()));
            let text = std::fs::read(&file).map_err(|e| named(e.to_string()))?;
            let manifest: WidgetManifest =
                serde_json::from_slice(&text).map_err(|e| named(e.to_string()))?;
            manifest.validate().map_err(|problems| {
                named(
                    problems
                        .iter()
                        .map(ToString::to_string)
                        .collect::<Vec<_>>()
                        .join("; "),
                )
            })?;
            let schema = Value::Object(manifest.config_schema.clone());
            let config = jsonschema::draft202012::new(&schema)
                .map_err(|e| named(format!("config_schema does not compile: {e}")))?;
            let key = (
                manifest.namespace.clone(),
                manifest.name.clone(),
                manifest.version.clone(),
            );
            if entries.contains_key(&key) {
                return Err(named(format!(
                    "{}/{} {} is declared by another manifest too",
                    key.0, key.1, key.2
                )));
            }
            let images = image_properties(&schema);
            entries.insert(
                key,
                Entry {
                    manifest,
                    config,
                    images,
                },
            );
        }
        Ok(Self { entries })
    }

    /// The manifests, ordered by namespace, name and version.
    #[must_use]
    pub fn manifests(&self) -> Vec<WidgetManifest> {
        self.entries.values().map(|e| e.manifest.clone()).collect()
    }

    /// The images a screen's config names, in the order of its placements; a value that is not a
    /// reference is left out, being a problem of [`Catalogue::check`].
    #[must_use]
    pub fn images(&self, config: &ScreenConfig) -> Vec<ImageRef> {
        let mut images = Vec::new();
        for (i, placement) in config.placements.iter().enumerate() {
            let w = &placement.widget;
            let key = (w.namespace.clone(), w.name.clone(), w.version.clone());
            for property in self.entries.get(&key).into_iter().flat_map(|e| &e.images) {
                if let Some(reference) = placement.config.get(property).and_then(image_asset) {
                    images.push(ImageRef {
                        placement: i,
                        property: property.clone(),
                        reference,
                    });
                }
            }
        }
        images
    }

    /// Every problem of a screen write (AC-16): the name, `ScreenConfig::validate`, the panel
    /// against the board's, each placement's widget in the catalogue, its size against the
    /// manifest and its config against the manifest's `config_schema`.
    #[must_use]
    pub fn check(&self, name: Option<&str>, config: &ScreenConfig, panel: &Panel) -> Vec<Problem> {
        let mut problems = Vec::new();
        if let Some(name) = name {
            let chars = name.chars().count();
            if !(1..=64).contains(&chars) {
                problems.push(Problem::new(
                    "/name",
                    format!("must be 1 to 64 characters, is {chars}"),
                ));
            }
            if name.chars().any(char::is_control) {
                problems.push(Problem::new("/name", "must hold no control character"));
            }
        }
        if let Err(found) = config.validate() {
            problems.extend(
                found
                    .into_iter()
                    .map(|p| Problem::new(format!("/config{}", p.pointer), p.message)),
            );
        }
        if &config.panel != panel {
            problems.push(Problem::new(
                "/config/panel",
                format!(
                    "must be the board's panel {}x{}, is {}x{}",
                    panel.width, panel.height, config.panel.width, config.panel.height
                ),
            ));
        }
        for (i, placement) in config.placements.iter().enumerate() {
            let at = format!("/config/placements/{i}");
            let w = &placement.widget;
            let key = (w.namespace.clone(), w.name.clone(), w.version.clone());
            let Some(entry) = self.entries.get(&key) else {
                problems.push(Problem::new(
                    format!("{at}/widget"),
                    format!(
                        "{}/{} {} is not in the catalogue",
                        w.namespace, w.name, w.version
                    ),
                ));
                continue;
            };
            if let Err(found) = check_placement_size(placement, &entry.manifest) {
                problems.extend(
                    found
                        .into_iter()
                        .map(|p| Problem::new(format!("{at}{}", p.pointer), p.message)),
                );
            }
            for property in &entry.images {
                let value = placement.config.get(property).filter(|v| !v.is_null());
                if value.is_some_and(|v| image_asset(v).is_none()) {
                    problems.push(Problem::new(
                        pointer(i, property),
                        "must be an image: an asset id and, if any, a fit",
                    ));
                }
            }
            let value = Value::Object(placement.config.clone());
            for error in entry.config.iter_errors(&value) {
                problems.push(Problem::new(
                    format!("{at}/config{}", error.instance_path()),
                    error.to_string(),
                ));
            }
        }
        problems
    }
}
