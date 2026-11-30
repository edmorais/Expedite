pub mod commands;
pub mod db;
pub mod error;
pub mod files;
pub mod state;

use state::AppState;
use std::sync::OnceLock;
use std::time::Instant;
use tauri::Manager;

/// When Expedite started, for timings measured from launch.
pub static STARTED: OnceLock<Instant> = OnceLock::new();

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    STARTED.get_or_init(Instant::now);
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // Reopens the window where it was: size, position, and maximized or not.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        // Open documents, at http://expedite.localhost/<id>, with range requests (see files.rs).
        .register_asynchronous_uri_scheme_protocol("expedite", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || {
                let state = app.state::<AppState>();
                responder.respond(files::serve(&state.files, &request));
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Expedite");
}
