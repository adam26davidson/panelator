//! The built-in widgets' manifests parse and validate (spec 216 AC-9 b): every
//! `widgets/*/manifest.json` of the repository is a `WidgetManifest` whose `validate` finds no
//! problem.

use std::path::Path;

use panelator_wire::WidgetManifest;

#[test]
fn every_builtin_manifest_parses_and_validates() {
    let widgets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../widgets");
    let mut dirs: Vec<_> = std::fs::read_dir(&widgets)
        .expect("the widgets directory")
        .map(|e| e.expect("an entry").path())
        .collect();
    dirs.sort();
    let mut seen = 0;
    for dir in dirs {
        let path = dir.join("manifest.json");
        if !path.is_file() {
            continue;
        }
        let text = std::fs::read_to_string(&path).expect("read");
        let manifest: WidgetManifest = serde_json::from_str(&text)
            .unwrap_or_else(|e| panic!("{}: not a WidgetManifest: {e}", path.display()));
        assert_eq!(manifest.validate(), Ok(()), "{}", path.display());
        seen += 1;
    }
    assert!(seen > 0, "no widgets/*/manifest.json found");
}
