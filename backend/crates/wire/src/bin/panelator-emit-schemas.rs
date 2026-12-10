//! Writes every file of `schemas/product/` (spec 210 AC-8, AC-9) and removes any file there it did
//! not write. Runs from any directory: the directory is found from the crate's.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

fn product_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../schemas/product")
}

fn existing(dir: &Path, prefix: &str, out: &mut Vec<String>) -> std::io::Result<()> {
    if !dir.exists() {
        return Ok(());
    }
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = format!("{prefix}{name}");
        if entry.file_type()?.is_dir() {
            existing(&entry.path(), &format!("{path}/"), out)?;
        } else {
            out.push(path);
        }
    }
    Ok(())
}

fn run() -> std::io::Result<()> {
    let dir = product_dir();
    let files = panelator_wire::emit::files();
    let written: BTreeSet<&str> = files.iter().map(|f| f.path.as_str()).collect();
    for file in &files {
        let path = dir.join(&file.path);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&path, &file.bytes)?;
    }
    let mut found = Vec::new();
    existing(&dir, "", &mut found)?;
    for path in found {
        if !written.contains(path.as_str()) {
            std::fs::remove_file(dir.join(&path))?;
            println!("removed schemas/product/{path}");
        }
    }
    println!("wrote {} files to schemas/product/", files.len());
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("panelator-emit-schemas: {e}");
            ExitCode::FAILURE
        }
    }
}
