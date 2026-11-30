//! Commands the UI calls through `invoke()`.

use crate::db;
use crate::error::Result;
use crate::files::{self, OpenedFile};
use crate::state::AppState;
use serde::Serialize;
use std::path::PathBuf;
use tauri::State;

#[tauri::command]
pub fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// App-wide settings, such as the theme, as one JSON object.
#[tauri::command]
pub fn get_settings(state: State<AppState>) -> Result<serde_json::Value> {
    db::settings::get_all(&state.db())
}

#[tauri::command]
pub fn set_setting(state: State<AppState>, key: String, value: serde_json::Value) -> Result<()> {
    db::settings::set(&state.db(), &key, &value)
}

/// The result of opening several files: those that opened, and a message for each that did not.
#[derive(Serialize)]
pub struct Opened {
    pub files: Vec<OpenedFile>,
    pub errors: Vec<String>,
}

/// Lets the UI read the files the user chose (in the Open dialog or by dropping them).
#[tauri::command]
pub fn open_files(state: State<AppState>, paths: Vec<String>) -> Opened {
    let mut opened = Opened { files: Vec::new(), errors: Vec::new() };
    for path in paths {
        match state.files.register(&PathBuf::from(&path)) {
            Ok(file) => opened.files.push(file),
            Err(e) => opened.errors.push(e.to_string()),
        }
    }
    opened
}

/// Shows the Open dialog and lets the UI read the files chosen. Nothing chosen gives no files.
#[tauri::command]
pub async fn pick_files(window: tauri::Window, state: State<'_, AppState>) -> Result<Opened> {
    let mut dialog = rfd::FileDialog::new()
        .set_title("Open")
        .add_filter("Documents and books", files::KINDS)
        .add_filter("PDF documents", &["pdf"])
        .add_filter("E-books", &files::KINDS[1..])
        .set_parent(&window);
    if let Some(dir) = state.last_dir() {
        dialog = dialog.set_directory(dir);
    }
    let chosen = dialog.pick_files().unwrap_or_default();
    if let Some(dir) = chosen.first().and_then(|p| p.parent()) {
        state.set_last_dir(dir.to_path_buf());
    }
    let paths = chosen.into_iter().map(|p| p.to_string_lossy().into_owned()).collect();
    Ok(open_files(state, paths))
}

/// The documents named on the command line, as when Windows opens a file with Expedite.
#[tauri::command]
pub fn launch_files(state: State<AppState>) -> Opened {
    let paths = std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .filter(|p| files::kind_of(p).is_some())
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    open_files(state, paths)
}

/// Writes a timing line to the log (standard error), with the bytes read from disk so far.
/// The UI sends one when a document shows its first page; see the speed targets in docs/PLAN.md.
#[tauri::command]
pub fn log_timing(state: State<AppState>, line: String) {
    let mb = state.files.served() as f64 / 1_048_576.0;
    let since = crate::STARTED.get().map(|t| t.elapsed().as_millis()).unwrap_or(0);
    eprintln!("[timing] {line}; {since} ms since Expedite started; {mb:.2} MB read from disk so far");
}
