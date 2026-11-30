use crate::files::Registry;
use rusqlite::Connection;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

/// Shared app state.
pub struct AppState {
    pub db: Mutex<Connection>,
    /// The files the UI may read over the `expedite` scheme.
    pub files: Registry,
    /// Roaming data, such as the database: %APPDATA%\Expedite.
    pub data_dir: PathBuf,
    /// Local cache, such as covers: %LOCALAPPDATA%\Expedite.
    pub cache_dir: PathBuf,
    /// The folder the Open dialog last chose from, during this run.
    last_dir: Mutex<Option<PathBuf>>,
    /// Files handed over by a second launch of Expedite, until the UI takes them.
    waiting: Mutex<Vec<PathBuf>>,
}

impl AppState {
    pub fn new(db: Connection, data_dir: PathBuf, cache_dir: PathBuf) -> Self {
        Self { db: Mutex::new(db), files: Registry::default(), data_dir, cache_dir, last_dir: Mutex::new(None), waiting: Mutex::new(Vec::new()) }
    }

    pub fn db(&self) -> MutexGuard<'_, Connection> {
        // A panic while the lock was held leaves the connection itself usable.
        self.db.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Covers for the start page: %LOCALAPPDATA%\Expedite\covers.
    pub fn covers_dir(&self) -> PathBuf {
        self.cache_dir.join("covers")
    }

    pub fn last_dir(&self) -> Option<PathBuf> {
        self.last_dir.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn add_waiting(&self, paths: Vec<PathBuf>) {
        self.waiting.lock().unwrap_or_else(|p| p.into_inner()).extend(paths);
    }

    pub fn take_waiting(&self) -> Vec<PathBuf> {
        std::mem::take(&mut *self.waiting.lock().unwrap_or_else(|p| p.into_inner()))
    }

    pub fn set_last_dir(&self, dir: PathBuf) {
        *self.last_dir.lock().unwrap_or_else(|p| p.into_inner()) = Some(dir);
    }
}
