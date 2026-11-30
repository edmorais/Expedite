// Prevents an extra console window on Windows in release builds. Do not remove.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // The installer runs Expedite with a flag to register or remove file types; then it does that
    // and exits without opening a window.
    let args: Vec<String> = std::env::args().collect();
    if expedite_lib::assoc::handle_install_flags(&args) {
        return;
    }
    expedite_lib::run()
}
