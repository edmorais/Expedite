pub mod assoc;
pub mod commands;
pub mod db;
pub mod error;
pub mod files;
pub mod state;
pub mod window;

use state::AppState;
use std::sync::OnceLock;
use std::time::Instant;
use tauri::{Emitter, Manager};

/// When Expedite started, for timings measured from launch.
pub static STARTED: OnceLock<Instant> = OnceLock::new();

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    STARTED.get_or_init(Instant::now);
    tauri::Builder::default()
        // One Expedite at a time: opening a file while it runs hands the file to the running
        // window, which opens it in a tab. This plugin has to be registered first.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let paths = commands::documents_in_args(args.into_iter().map(Into::into), std::path::Path::new(&cwd));
            if let Some(state) = app.try_state::<AppState>() {
                state.add_waiting(paths);
                let _ = app.emit("files-waiting", ());
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Open documents, at http://expedite.localhost/<id>, with range requests (see files.rs).
        .register_asynchronous_uri_scheme_protocol("expedite", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || {
                let state = app.state::<AppState>();
                responder.respond(files::serve(&state.files, &state.covers_dir(), &request));
            });
        })
        .setup(|app| {
            // Expedite keeps its data in %APPDATA%\Expedite and its cache in
            // %LOCALAPPDATA%\Expedite. EXPEDITE_DATA_DIR puts both in one folder instead, to try a
            // build without touching your own history and settings.
            let (data_dir, cache_dir) = match std::env::var_os("EXPEDITE_DATA_DIR") {
                Some(dir) => {
                    let dir = std::path::PathBuf::from(dir);
                    (dir.clone(), dir.join("cache"))
                }
                None => (
                    app.path().data_dir()?.join("Expedite"),
                    app.path().local_data_dir()?.join("Expedite"),
                ),
            };
            let conn = db::open(&data_dir.join("expedite.db"))?;
            // The window reopens where it was (see window.rs). Before 1.1 that was kept in the
            // config folder; it is read from there once, except when trying a build.
            if let Some(main) = app.get_webview_window("main") {
                let legacy = std::env::var_os("EXPEDITE_DATA_DIR").is_none().then(|| app.path().app_config_dir().ok()).flatten();
                window::restore(&main, &data_dir, legacy);
            }
            app.manage(AppState::new(conn, data_dir, cache_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_version,
            commands::get_settings,
            commands::set_setting,
            commands::open_files,
            commands::launch_files,
            commands::pick_files,
            commands::log_timing,
            commands::take_waiting_files,
            commands::load_session,
            commands::save_session,
            commands::documents_opened,
            commands::save_position,
            commands::set_document_info,
            commands::needs_cover,
            commands::save_cover,
            commands::recent_documents,
            commands::set_pinned,
            commands::forget_document,
            commands::clear_history,
            commands::locate_document,
            commands::ask,
            commands::ask3,
            commands::save_pdf,
            commands::save_pdf_copy,
            commands::list_notes,
            commands::add_note,
            commands::update_note,
            commands::delete_note,
            commands::export_notes,
            commands::file_types,
            commands::set_file_type,
            commands::open_default_apps,
            commands::show_in_folder,
            commands::save_window_state,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Expedite");
}
