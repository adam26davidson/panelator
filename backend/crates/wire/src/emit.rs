//! Builds every file of `schemas/product/` in memory (spec 210 AC-8, AC-9): the four schemas, the
//! fixtures and their index.

use schemars::{JsonSchema, schema_for};
use serde::Serialize;

use crate::fixtures::{self, Expect};
use crate::{BackendMessage, BoardMessage, ScreenConfig, WidgetManifest};

/// The schema of the screen config.
pub const SCREEN_CONFIG_SCHEMA: &str = "screen-config.schema.json";
/// The schema of the widget manifest.
pub const WIDGET_MANIFEST_SCHEMA: &str = "widget-manifest.schema.json";
/// The schema of a message from a board.
pub const BOARD_MESSAGE_SCHEMA: &str = "board-message.schema.json";
/// The schema of a message from the backend.
pub const BACKEND_MESSAGE_SCHEMA: &str = "backend-message.schema.json";

/// One file of `schemas/product/`: its path relative to that directory, with `/` between
/// components, and its bytes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct File {
    /// The path relative to `schemas/product/`.
    pub path: String,
    /// The file's bytes.
    pub bytes: Vec<u8>,
}

/// `serde_json`'s pretty form with a final newline.
pub(crate) fn pretty<T: Serialize + ?Sized>(value: &T) -> Vec<u8> {
    let mut bytes = serde_json::to_vec_pretty(value).unwrap_or_default();
    bytes.push(b'\n');
    bytes
}

fn schema<T: JsonSchema>(path: &str) -> File {
    File {
        path: path.into(),
        bytes: pretty(&schema_for!(T)),
    }
}

/// Every file of `schemas/product/`, in the order of their paths.
#[must_use]
pub fn files() -> Vec<File> {
    let mut files = vec![
        schema::<ScreenConfig>(SCREEN_CONFIG_SCHEMA),
        schema::<WidgetManifest>(WIDGET_MANIFEST_SCHEMA),
        schema::<BoardMessage>(BOARD_MESSAGE_SCHEMA),
        schema::<BackendMessage>(BACKEND_MESSAGE_SCHEMA),
    ];
    let all = fixtures::all();
    let index: Vec<serde_json::Value> = all
        .iter()
        .map(|f| {
            let mut entry = serde_json::Map::new();
            entry.insert("file".into(), f.file.clone().into());
            entry.insert("schema".into(), f.schema.into());
            match &f.expect {
                Expect::Accept { value, encoding } => {
                    entry.insert("expect".into(), "accept".into());
                    if let Some(value) = value {
                        entry.insert("value".into(), value.clone().into());
                    }
                    if let Some(encoding) = encoding {
                        entry.insert("encoding".into(), encoding.clone().into());
                    }
                }
                Expect::Reject(kind) => {
                    entry.insert("expect".into(), "reject".into());
                    entry.insert("error".into(), (*kind).into());
                }
            }
            serde_json::Value::Object(entry)
        })
        .collect();
    files.push(File {
        path: "fixtures/index.json".into(),
        bytes: pretty(&serde_json::json!({ "fixtures": index })),
    });
    files.extend(all.into_iter().map(|f| File {
        path: format!("fixtures/{}", f.file),
        bytes: f.bytes,
    }));
    files.sort_by(|a, b| a.path.cmp(&b.path));
    files
}
