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
    register_all(&state, paths.into_iter().map(PathBuf::from))
}

pub fn register_all(state: &AppState, paths: impl IntoIterator<Item = PathBuf>) -> Opened {
    let mut opened = Opened { files: Vec::new(), errors: Vec::new() };
    for path in paths {
        match state.files.register(&path) {
            Ok(file) => opened.files.push(file),
            Err(e) => opened.errors.push(e.to_string()),
        }
    }
    opened
}

/// The documents in command-line arguments (after the program's own name), with relative
/// paths taken from `cwd`. Other arguments are ignored.
pub fn documents_in_args(args: impl IntoIterator<Item = std::ffi::OsString>, cwd: &std::path::Path) -> Vec<PathBuf> {
    args.into_iter()
        .skip(1)
        .map(PathBuf::from)
        .filter(|p| files::kind_of(p).is_some())
        .map(|p| if p.is_absolute() { p } else { cwd.join(p) })
        .collect()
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
    let cwd = std::env::current_dir().unwrap_or_default();
    let mut paths = documents_in_args(std::env::args_os(), &cwd);
    // Files from a second launch that arrived before the UI was listening.
    paths.extend(state.take_waiting());
    register_all(&state, paths)
}

/// Files handed over by a second launch of Expedite (see the single-instance plugin in lib.rs).
#[tauri::command]
pub fn take_waiting_files(state: State<AppState>) -> Opened {
    let paths = state.take_waiting();
    register_all(&state, paths)
}

/// The open panes and tabs, as the UI last saved them, or nothing the first time.
#[tauri::command]
pub fn load_session(state: State<AppState>) -> Result<Option<serde_json::Value>> {
    db::session::load(&state.db())
}

#[tauri::command]
pub fn save_session(state: State<AppState>, layout: serde_json::Value) -> Result<()> {
    db::session::save(&state.db(), &layout)
}

/// Writes a timing line to the log (standard error), with the bytes read from disk so far.
/// The UI sends one when a document shows its first page; see the speed targets in docs/PLAN.md.
#[tauri::command]
pub fn log_timing(state: State<AppState>, line: String) {
    let mb = state.files.served() as f64 / 1_048_576.0;
    let since = crate::STARTED.get().map(|t| t.elapsed().as_millis()).unwrap_or(0);
    eprintln!("[timing] {line}; {since} ms since Expedite started; {mb:.2} MB read from disk so far");
}

// History and positions

/// The facts that identify the file at `path`, for the history.
fn facts_of(path: &std::path::Path) -> Result<(String, &'static str, u64, i64, String)> {
    let kind = files::kind_of(path).ok_or_else(|| crate::error::Error::msg(format!("Not a document: {}", path.display())))?;
    let meta = std::fs::metadata(path)?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    Ok((path.to_string_lossy().into_owned(), kind, meta.len(), modified, files::fingerprint(path)?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentRecord {
    pub path: String,
    pub id: i64,
    pub position: Option<serde_json::Value>,
}

/// Records that documents are open and returns each one's id and last position. `touch` puts
/// them at the top of the history and in Windows' recent documents (a file the user opened);
/// restoring tabs at start does not. Paths that cannot be read are left out.
#[tauri::command]
pub fn documents_opened(state: State<AppState>, paths: Vec<String>, touch: bool) -> Vec<DocumentRecord> {
    let mut out = Vec::new();
    for path in paths {
        let Ok((path, kind, size, modified, fingerprint)) = facts_of(std::path::Path::new(&path)) else { continue };
        let facts = db::documents::FileFacts { path: &path, kind, size, modified, fingerprint: &fingerprint };
        match db::documents::opened(&mut state.db(), &facts, touch) {
            Ok(known) => {
                if touch {
                    add_to_recent_documents(&path);
                }
                out.push(DocumentRecord { path, id: known.id, position: known.position });
            }
            Err(e) => eprintln!("could not record {path}: {e}"),
        }
    }
    out
}

/// Adds a file to Windows' recent documents, which the taskbar jump list shows for file types
/// registered to Expedite.
fn add_to_recent_documents(path: &str) {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let wide: Vec<u16> = std::ffi::OsStr::new(path).encode_wide().chain(Some(0)).collect();
        std::thread::spawn(move || unsafe {
            windows_sys::Win32::UI::Shell::SHAddToRecentDocs(windows_sys::Win32::UI::Shell::SHARD_PATHW as u32, wide.as_ptr().cast());
        });
    }
    #[cfg(not(windows))]
    let _ = path;
}

#[tauri::command]
pub fn save_position(state: State<AppState>, id: i64, position: serde_json::Value, progress: Option<f64>) -> Result<()> {
    db::documents::save_position(&state.db(), id, &position, progress)
}

#[tauri::command]
pub fn set_document_info(state: State<AppState>, id: i64, title: Option<String>, author: Option<String>) -> Result<()> {
    db::documents::set_info(&state.db(), id, title.as_deref(), author.as_deref())
}

/// Whether a document still needs a cover made.
#[tauri::command]
pub fn needs_cover(state: State<AppState>, id: i64) -> Result<bool> {
    let db = state.db();
    if !db::documents::has_cover(&db, id)? {
        return Ok(true);
    }
    let name = db::documents::get(&db, id)?.and_then(|r| r.cover);
    Ok(!name.is_some_and(|n| state.covers_dir().join(n).exists()))
}

/// Saves a document's cover (JPEG bytes, as the request body; the id in the `x-document`
/// header). Covers are named by fingerprint, so copies of a file share one.
#[tauri::command]
pub fn save_cover(state: State<AppState>, request: tauri::ipc::Request) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(crate::error::Error::msg("save_cover expects the image as the request body"));
    };
    let id: i64 = request
        .headers()
        .get("x-document")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| crate::error::Error::msg("save_cover needs an x-document header"))?;
    if bytes.len() > 2 * 1024 * 1024 || !bytes.starts_with(&[0xFF, 0xD8]) {
        return Err(crate::error::Error::msg("A cover must be a JPEG of at most 2 MB"));
    }
    let db = state.db();
    let fingerprint = db::documents::fingerprint_of(&db, id)?.ok_or_else(|| crate::error::Error::msg("No such document"))?;
    let name = format!("{fingerprint}.jpg");
    let dir = state.covers_dir();
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join(&name), bytes)?;
    db::documents::set_cover(&db, id, &name)?;
    Ok(name)
}

#[tauri::command]
pub fn recent_documents(state: State<AppState>, limit: Option<usize>) -> Result<Vec<db::documents::Recent>> {
    db::documents::recent(&state.db(), limit.unwrap_or(60))
}

#[tauri::command]
pub fn set_pinned(state: State<AppState>, id: i64, pinned: bool) -> Result<()> {
    db::documents::set_pinned(&state.db(), id, pinned)
}

#[tauri::command]
pub fn forget_document(state: State<AppState>, id: i64) -> Result<()> {
    db::documents::forget(&state.db(), id)
}

#[tauri::command]
pub fn clear_history(state: State<AppState>) -> Result<()> {
    db::documents::clear(&state.db())
}

/// Asks where a missing document went and points its history entry there. Gives the updated
/// entry, or nothing if the user cancelled.
#[tauri::command]
pub async fn locate_document(window: tauri::Window, state: State<'_, AppState>, id: i64) -> Result<Option<db::documents::Recent>> {
    let Some(entry) = db::documents::get(&state.db(), id)? else { return Ok(None) };
    let ext = std::path::Path::new(&entry.path).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let mut dialog = rfd::FileDialog::new().set_title(format!("Where is {}?", entry.name)).set_parent(&window);
    if !ext.is_empty() {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    dialog = dialog.add_filter("Documents and books", files::KINDS);
    if let Some(dir) = std::path::Path::new(&entry.path).parent().filter(|d| d.exists()) {
        dialog = dialog.set_directory(dir);
    }
    let Some(chosen) = dialog.pick_file() else { return Ok(None) };
    let (path, kind, size, modified, fingerprint) = facts_of(&chosen)?;
    let facts = db::documents::FileFacts { path: &path, kind, size, modified, fingerprint: &fingerprint };
    db::documents::relocate(&mut state.db(), id, &facts)?;
    db::documents::get(&state.db(), id)
}

/// Asks a yes-or-no question in a native Windows dialog. True when the user chose `ok`.
#[tauri::command]
pub async fn ask(window: tauri::Window, title: String, message: String, ok: String) -> bool {
    let answer = rfd::MessageDialog::new()
        .set_title(&title)
        .set_description(&message)
        .set_level(rfd::MessageLevel::Warning)
        .set_buttons(rfd::MessageButtons::OkCancelCustom(ok.clone(), "Cancel".into()))
        .set_parent(&window)
        .show();
    matches!(answer, rfd::MessageDialogResult::Custom(ref chosen) if *chosen == ok) || matches!(answer, rfd::MessageDialogResult::Ok)
}

// Saving annotated PDFs

fn header<'a>(request: &'a tauri::ipc::Request, name: &str) -> Option<&'a str> {
    request.headers().get(name).and_then(|v| v.to_str().ok())
}

fn raw_body<'a>(request: &'a tauri::ipc::Request) -> Result<&'a [u8]> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes),
        _ => Err(crate::error::Error::msg("Expected the file's bytes as the request body")),
    }
}

/// The registered file a save request names (`x-file`). Only files the user opened can be saved.
fn requested_file(state: &AppState, request: &tauri::ipc::Request) -> Result<PathBuf> {
    header(request, "x-file")
        .and_then(|v| v.parse::<u64>().ok())
        .and_then(|id| state.files.path(id))
        .ok_or_else(|| crate::error::Error::msg("This document is not open"))
}

/// Saves an annotated PDF into its original file (the bytes are the request body). The file
/// must not have changed on disk since `x-expected-modified`, unless `x-force` is "1".
#[tauri::command]
pub fn save_pdf(state: State<AppState>, request: tauri::ipc::Request) -> Result<files::SaveOutcome> {
    let path = requested_file(&state, &request)?;
    let bytes = raw_body(&request)?;
    if !bytes.starts_with(b"%PDF-") {
        return Err(crate::error::Error::msg("That is not a PDF"));
    }
    let expected: i64 = header(&request, "x-expected-modified").and_then(|v| v.parse().ok()).unwrap_or(0);
    let force = header(&request, "x-force") == Some("1");
    let outcome = files::save_replacing(&path, bytes, expected, force)?;
    if outcome.saved {
        // The file's fingerprint changed; keep its history entry pointing at it.
        let _ = documents_opened(state, vec![path.to_string_lossy().into_owned()], false);
    }
    Ok(outcome)
}

/// Saves an annotated PDF as a new file, chosen in a Save dialog. Gives its path, or nothing
/// if the user cancelled.
#[tauri::command]
pub async fn save_pdf_copy(window: tauri::Window, state: State<'_, AppState>, request: tauri::ipc::Request<'_>) -> Result<Option<String>> {
    let original = requested_file(&state, &request)?;
    let bytes = raw_body(&request)?;
    if !bytes.starts_with(b"%PDF-") {
        return Err(crate::error::Error::msg("That is not a PDF"));
    }
    let stem = original.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Document".into());
    let mut dialog = rfd::FileDialog::new()
        .set_title("Save a copy")
        .set_file_name(format!("{stem} (annotated).pdf"))
        .add_filter("PDF document", &["pdf"])
        .set_parent(&window);
    if let Some(dir) = original.parent() {
        dialog = dialog.set_directory(dir);
    }
    let Some(mut target) = dialog.save_file() else { return Ok(None) };
    if target.extension().is_none() {
        target.set_extension("pdf");
    }
    if dunce_eq(&target, &original) {
        return Err(crate::error::Error::msg("To save into the open file, use Save (Ctrl+S)."));
    }
    files::write_new(&target, bytes)?;
    Ok(Some(target.to_string_lossy().into_owned()))
}

fn dunce_eq(a: &std::path::Path, b: &std::path::Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Asks a question with three answers, in a native Windows dialog: "yes", "no" or "cancel".
#[tauri::command]
pub async fn ask3(window: tauri::Window, title: String, message: String, yes: String, no: String) -> &'static str {
    let answer = rfd::MessageDialog::new()
        .set_title(&title)
        .set_description(&message)
        .set_level(rfd::MessageLevel::Warning)
        .set_buttons(rfd::MessageButtons::YesNoCancelCustom(yes.clone(), no.clone(), "Cancel".into()))
        .set_parent(&window)
        .show();
    match answer {
        rfd::MessageDialogResult::Custom(c) if c == yes => "yes",
        rfd::MessageDialogResult::Custom(c) if c == no => "no",
        rfd::MessageDialogResult::Yes => "yes",
        rfd::MessageDialogResult::No => "no",
        _ => "cancel",
    }
}

// Book highlights and notes

#[tauri::command]
pub fn list_notes(state: State<AppState>, document: i64) -> Result<Vec<db::notes::Note>> {
    db::notes::list(&state.db(), document)
}

#[tauri::command]
pub fn add_note(
    state: State<AppState>,
    document: i64,
    cfi: String,
    color: String,
    quote: String,
    chapter: Option<String>,
    note: Option<String>,
) -> Result<i64> {
    db::notes::add(&state.db(), document, &cfi, &color, &quote, chapter.as_deref(), note.as_deref())
}

#[tauri::command]
pub fn update_note(state: State<AppState>, id: i64, color: String, note: Option<String>) -> Result<()> {
    db::notes::update(&state.db(), id, &color, note.as_deref())
}

#[tauri::command]
pub fn delete_note(state: State<AppState>, id: i64) -> Result<()> {
    db::notes::delete(&state.db(), id)
}

/// Saves a book's notes as Markdown, in a file chosen in a Save dialog. Gives its path, or
/// nothing if the user cancelled.
#[tauri::command]
pub async fn export_notes(window: tauri::Window, name: String, markdown: String) -> Result<Option<String>> {
    let clean: String = name.chars().map(|c| if r#"<>:"/\|?*"#.contains(c) || c.is_control() { '_' } else { c }).collect();
    let dialog = rfd::FileDialog::new()
        .set_title("Export notes")
        .set_file_name(format!("{} (notes).md", clean.trim()))
        .add_filter("Markdown", &["md"])
        .set_parent(&window);
    let Some(mut target) = dialog.save_file() else { return Ok(None) };
    if target.extension().is_none() {
        target.set_extension("md");
    }
    files::write_new(&target, markdown.as_bytes())?;
    Ok(Some(target.to_string_lossy().into_owned()))
}

// File types and Windows' Default apps

/// The document types Expedite can open from File Explorer, and whether it is registered for each.
#[tauri::command]
pub fn file_types() -> Vec<crate::assoc::FileType> {
    crate::assoc::Registrar::from_env().file_types()
}

/// Registers Expedite for a type, or removes it. Gives every type's state after.
#[tauri::command]
pub fn set_file_type(kind: String, on: bool) -> Result<Vec<crate::assoc::FileType>> {
    let registrar = crate::assoc::Registrar::from_env();
    if on {
        registrar.register(&kind, &std::env::current_exe()?)?;
    } else {
        registrar.unregister(&kind)?;
    }
    crate::assoc::notify_changed();
    Ok(registrar.file_types())
}

/// Opens Windows' Default apps page for Expedite, where the user can make it the default.
#[tauri::command]
pub fn open_default_apps(app: tauri::AppHandle) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(format!("ms-settings:defaultapps?registeredAppUser={}", crate::assoc::APP_NAME), None::<&str>)
        .map_err(|e| crate::error::Error::msg(format!("Could not open Windows' Default apps: {e}")))
}

/// Saves where the window is now; it is also saved when it closes (see window.rs).
#[tauri::command]
pub fn save_window_state(app: tauri::AppHandle) {
    use tauri::Manager;
    if let Some(keeper) = app.try_state::<crate::window::WindowKeeper>() {
        keeper.save();
    }
}

/// Opens File Explorer at a file, with the file selected.
#[tauri::command]
pub fn show_in_folder(app: tauri::AppHandle, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|e| crate::error::Error::msg(format!("Could not show {path} in File Explorer: {e}")))
}
