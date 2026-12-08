//! Assembles every `.wat` file of a directory into `.wasm` files in another: the fixture modules of
//! the firmware's host tests and of the board's budget check. Their bytes are not committed.

use std::path::PathBuf;
use std::process::ExitCode;

fn assemble(source: &PathBuf, output: &PathBuf) -> Result<(), String> {
    std::fs::create_dir_all(output).map_err(|e| format!("{}: {e}", output.display()))?;
    let entries = std::fs::read_dir(source).map_err(|e| format!("{}: {e}", source.display()))?;
    for entry in entries {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().is_none_or(|e| e != "wat") {
            continue;
        }
        let bytes = wat::parse_file(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        let Some(stem) = path.file_stem() else {
            continue;
        };
        let to = output.join(stem).with_extension("wasm");
        // Left alone when unchanged, so a build does not redo what depends on it.
        if std::fs::read(&to).ok().as_deref() != Some(bytes.as_slice()) {
            std::fs::write(&to, bytes).map_err(|e| format!("{}: {e}", to.display()))?;
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1).map(PathBuf::from);
    let (Some(source), Some(output), None) = (args.next(), args.next(), args.next()) else {
        eprintln!("usage: panelator-assemble-fixtures <wat directory> <output directory>");
        return ExitCode::FAILURE;
    };
    match assemble(&source, &output) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}
