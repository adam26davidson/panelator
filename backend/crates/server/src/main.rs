//! `panelator-backend`: the backend's process (spec 217). Everything is in the library.

fn main() -> std::process::ExitCode {
    panelator_backend::main_with_args(std::env::args_os())
}
