use rusqlite::Connection;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

/// Shared app state.
pub struct AppState {
    pub db: Mutex<Connection>,
    /// Roaming data, such as the database: %APPDATA%\Expedite.
    pub data_dir: PathBuf,
    /// Local cache, such as covers: %LOCALAPPDATA%\Expedite.
    pub cache_dir: PathBuf,
}

impl AppState {
    pub fn new(db: Connection, data_dir: PathBuf, cache_dir: PathBuf) -> Self {
        Self { db: Mutex::new(db), data_dir, cache_dir }
    }

    pub fn db(&self) -> MutexGuard<'_, Connection> {
        // A panic while the lock was held leaves the connection itself usable.
        self.db.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}
