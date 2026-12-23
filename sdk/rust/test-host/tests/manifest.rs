//! `panelator-test-host manifest`: a module against its manifest (spec 216 AC-10).

use std::path::{Path, PathBuf};
use std::process::Command;

mod common;

use panelator_test_host::tool::manifest_check;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .unwrap()
}

fn clock_manifest() -> PathBuf {
    root().join("widgets/clock/manifest.json")
}

fn clock_module() -> PathBuf {
    let path = root().join("target/widgets/clock.wasm");
    assert!(
        path.exists(),
        "the widget modules are not built: run sdk/rust/build-widgets.sh (clock.wasm is missing)"
    );
    path
}

fn changed(edit: impl FnOnce(&mut serde_json::Value)) -> Vec<u8> {
    let mut m: serde_json::Value =
        serde_json::from_slice(&std::fs::read(clock_manifest()).unwrap()).unwrap();
    edit(&mut m);
    serde_json::to_vec(&m).unwrap()
}

fn tool(args: &[&Path]) -> (i32, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_panelator-test-host"))
        .arg("manifest")
        .args(args)
        .output()
        .unwrap();
    (
        out.status.code().unwrap(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

#[test]
fn the_clock_agrees_with_its_manifest() {
    let (code, err) = tool(&[&clock_manifest(), &clock_module()]);
    assert_eq!((code, err.as_str()), (0, ""));
}

#[test]
fn the_image_widget_agrees_with_its_manifest() {
    let module = root().join("target/widgets/image.wasm");
    assert!(
        module.exists(),
        "the widget modules are not built: run sdk/rust/build-widgets.sh (image.wasm is missing)"
    );
    let (code, err) = tool(&[&root().join("widgets/image/manifest.json"), &module]);
    assert_eq!((code, err.as_str()), (0, ""));
}

#[test]
fn a_changed_update_rate_fails_naming_it() {
    let dir = std::env::temp_dir().join(format!("pn-manifest-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("manifest.json");
    std::fs::write(&path, changed(|m| m["update_hz"] = 2.into())).unwrap();
    let (code, err) = tool(&[&path, &clock_module()]);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(code, 1);
    assert_eq!(err, "update_hz: manifest 2, module 1\n");
}

#[test]
fn each_differing_field_is_named_with_both_values() {
    let wasm = std::fs::read(clock_module()).unwrap();
    let m = changed(|m| {
        m["abi"] = "0.2".into();
        m["size"]["default"]["height"] = 16.into();
    });
    assert_eq!(
        manifest_check(&m, &wasm).unwrap(),
        [
            "abi: manifest \"0.2\", module \"0.1\"",
            "size.default: manifest 64 by 16, module 64 by 32"
        ]
    );
    let m = changed(|m| {
        m.as_object_mut().unwrap().remove("update_hz");
    });
    assert_eq!(
        manifest_check(&m, &wasm).unwrap(),
        ["update_hz: manifest absent, module 1"]
    );
}

#[test]
fn usage_and_load_errors_exit_2() {
    let (code, _) = tool(&[&clock_manifest()]);
    assert_eq!(code, 2);
    let (code, err) = tool(&[&clock_manifest(), &clock_manifest()]);
    assert_eq!(code, 2);
    assert!(err.contains("load error"), "{err}");
    assert!(manifest_check(b"not json", &std::fs::read(clock_module()).unwrap()).is_err());
}

/// A module stating 0.3 that imports `import` (or nothing), 64 by 32 at 1 Hz, and a manifest
/// that agrees with it in `abi`, `update_hz` and `size.default` and has `storage_bytes`.
fn store_pair(import: &str, storage_bytes: Option<u64>) -> (Vec<u8>, Vec<u8>) {
    let wasm = common::Wat {
        version: 3,
        imports: import.into(),
        ..common::Wat::default()
    }
    .bytes();
    let manifest = serde_json::json!({
        "abi": "0.3",
        "update_hz": 1,
        "size": {"default": {"width": 64, "height": 32}},
        "storage_bytes": storage_bytes,
    });
    (serde_json::to_vec(&manifest).unwrap(), wasm)
}

const KV_SET: &str = r#"(import "panelator" "kv_set" (func (param i32 i32 i32 i32) (result i32)))"#;

#[test]
fn storage_bytes_is_checked_against_the_cap_and_the_imports() {
    let (m, w) = store_pair(KV_SET, Some(4097));
    let d = manifest_check(&m, &w).unwrap();
    assert_eq!(d.len(), 1, "{d:?}");
    assert!(d[0].contains("storage_bytes") && d[0].contains("4097") && d[0].contains("4096"));
    let (m, w) = store_pair(KV_SET, Some(0));
    let d = manifest_check(&m, &w).unwrap();
    assert!(
        d.len() == 1 && d[0].contains("storage_bytes") && d[0].contains("kv_set"),
        "{d:?}"
    );
    let (m, w) = store_pair("", Some(64));
    let d = manifest_check(&m, &w).unwrap();
    assert!(
        d.len() == 1 && d[0].contains("storage_bytes") && d[0].contains("none"),
        "{d:?}"
    );
    let (m, w) = store_pair(KV_SET, Some(4096));
    assert!(manifest_check(&m, &w).unwrap().is_empty());
    let (m, w) = store_pair("", Some(0));
    assert!(manifest_check(&m, &w).unwrap().is_empty());
    let (m, w) = store_pair("", None);
    let d = manifest_check(&m, &w).unwrap();
    assert!(
        d.len() == 1 && d[0].contains("storage_bytes") && d[0].contains("absent"),
        "{d:?}"
    );
}
