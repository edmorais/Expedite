pub mod commands;
pub mod db;
pub mod error;
pub mod state;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Expedite");
}
