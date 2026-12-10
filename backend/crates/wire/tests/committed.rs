//! The committed output is what Rust emits (spec 210 AC-10): every file of `schemas/product/`, byte
//! for byte, and no other file there.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use panelator_wire::REGENERATE_COMMAND;

fn product_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../schemas/product")
}

fn on_disk(dir: &Path, prefix: &str, out: &mut BTreeMap<String, Vec<u8>>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries {
        let entry = entry.expect("a directory entry");
        let path = format!("{prefix}{}", entry.file_name().to_string_lossy());
        if entry.file_type().expect("a file type").is_dir() {
            on_disk(&entry.path(), &format!("{path}/"), out);
        } else {
            out.insert(path, std::fs::read(entry.path()).expect("read"));
        }
    }
}

#[test]
fn committed() {
    let mut disk = BTreeMap::new();
    on_disk(&product_dir(), "", &mut disk);
    let mut wrong = Vec::new();
    for file in panelator_wire::emit::files() {
        match disk.remove(&file.path) {
            None => wrong.push(format!("schemas/product/{} is missing", file.path)),
            Some(bytes) if bytes != file.bytes => {
                wrong.push(format!(
                    "schemas/product/{} differs from what Rust emits",
                    file.path
                ));
            }
            Some(_) => {}
        }
    }
    for path in disk.keys() {
        wrong.push(format!(
            "schemas/product/{path} is not written by the emitter"
        ));
    }
    assert!(
        wrong.is_empty(),
        "the committed schemas and fixtures are not what Rust emits:\n  {}\nRun `{REGENERATE_COMMAND}` and commit the result.",
        wrong.join("\n  ")
    );
}

#[test]
fn two_runs_are_identical() {
    assert_eq!(panelator_wire::emit::files(), panelator_wire::emit::files());
}
