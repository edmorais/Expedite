//! Documents ever opened: the history of recent files, where each was left, pins and covers.
//!
//! A document is found by its path, or, when that fails, by its fingerprint (a hash of its first
//! and last 64 KB and its size). So a file that was renamed or moved keeps its place, and a
//! copy of a file starts where the original was left.

use crate::db::{now_ms, write_tx};
use crate::error::Result;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;

/// What the UI needs when it opens a document.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Known {
    pub id: i64,
    /// Where the reader stood last time, if anywhere.
    pub position: Option<Value>,
}

/// The facts about a file on disk that identify it.
#[derive(Debug, Clone)]
pub struct FileFacts<'a> {
    pub path: &'a str,
    pub kind: &'a str,
    pub size: u64,
    pub modified: i64,
    pub fingerprint: &'a str,
}

/// One entry in the history.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    pub id: i64,
    pub path: String,
    pub name: String,
    pub kind: String,
    pub title: Option<String>,
    pub author: Option<String>,
    pub progress: Option<f64>,
    pub pinned: bool,
    pub last_opened: i64,
    /// File name of the cover in the covers cache.
    pub cover: Option<String>,
    /// The file is still where it was last opened from.
    pub exists: bool,
}

fn file_name(path: &str) -> String {
    Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string())
}

fn position_of(text: Option<String>) -> Option<Value> {
    text.and_then(|t| serde_json::from_str(&t).ok())
}

/// Records that a document is open, and returns its id and last position. `touch` puts it at
/// the top of the history (an open the user made); restoring tabs at start does not.
pub fn opened(conn: &mut Connection, f: &FileFacts, touch: bool) -> Result<Known> {
    let tx = write_tx(conn)?;
    let now = now_ms();

    // Known by its path.
    let by_path: Option<(i64, Option<String>)> = tx
        .query_row("SELECT id, position FROM documents WHERE path = ?1", [f.path], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let known = if let Some((id, position)) = by_path {
        tx.execute(
            "UPDATE documents SET kind = ?2, size = ?3, modified = ?4, fingerprint = ?5,
                 last_opened = CASE WHEN ?6 THEN ?7 ELSE last_opened END,
                 in_history = CASE WHEN ?6 THEN 1 ELSE in_history END
             WHERE id = ?1",
            params![id, f.kind, f.size as i64, f.modified, f.fingerprint, touch, now],
        )?;
        Known { id, position: position_of(position) }
    } else {
        // Known by its contents: the same file renamed or moved, or a copy.
        let twin: Option<(i64, String, Option<String>, Option<String>, Option<String>, Option<f64>, Option<String>, bool)> = tx
            .query_row(
                "SELECT id, path, position, title, author, progress, cover, pinned FROM documents
                 WHERE fingerprint = ?1 ORDER BY last_opened DESC LIMIT 1",
                [f.fingerprint],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)),
            )
            .optional()?;
        match twin {
            Some((id, old_path, position, ..)) if !Path::new(&old_path).exists() => {
                // Moved or renamed: the entry follows the file.
                tx.execute(
                    "UPDATE documents SET path = ?2, kind = ?3, size = ?4, modified = ?5,
                         last_opened = CASE WHEN ?6 THEN ?7 ELSE last_opened END,
                         in_history = CASE WHEN ?6 THEN 1 ELSE in_history END
                     WHERE id = ?1",
                    params![id, f.path, f.kind, f.size as i64, f.modified, touch, now],
                )?;
                Known { id, position: position_of(position) }
            }
            twin => {
                // New, or a copy of a file that is still there: a new entry, starting where the
                // original was left.
                let (position, title, author, progress, cover) = match twin {
                    Some((_, _, p, t, a, pr, c, _)) => (p, t, a, pr, c),
                    None => (None, None, None, None, None),
                };
                tx.execute(
                    "INSERT INTO documents (path, kind, size, modified, fingerprint, title, author, position, progress, cover,
                         in_history, first_opened, last_opened)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
                    params![f.path, f.kind, f.size as i64, f.modified, f.fingerprint, title, author, position, progress, cover, touch, now],
                )?;
                Known { id: tx.last_insert_rowid(), position: position_of(position) }
            }
        }
    };
    tx.commit()?;
    Ok(known)
}

pub fn save_position(conn: &Connection, id: i64, position: &Value, progress: Option<f64>) -> Result<()> {
    conn.execute(
        "UPDATE documents SET position = ?2, progress = COALESCE(?3, progress) WHERE id = ?1",
        params![id, position.to_string(), progress],
    )?;
    Ok(())
}

/// Title and author, as read from the document. Empty values leave what is there.
pub fn set_info(conn: &Connection, id: i64, title: Option<&str>, author: Option<&str>) -> Result<()> {
    let clean = |s: Option<&str>| s.map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    conn.execute(
        "UPDATE documents SET title = COALESCE(?2, title), author = COALESCE(?3, author) WHERE id = ?1",
        params![id, clean(title), clean(author)],
    )?;
    Ok(())
}

pub fn set_cover(conn: &Connection, id: i64, cover: &str) -> Result<()> {
    conn.execute("UPDATE documents SET cover = ?2 WHERE id = ?1", params![id, cover])?;
    Ok(())
}

pub fn fingerprint_of(conn: &Connection, id: i64) -> Result<Option<String>> {
    Ok(conn.query_row("SELECT fingerprint FROM documents WHERE id = ?1", [id], |r| r.get(0)).optional()?)
}

pub fn has_cover(conn: &Connection, id: i64) -> Result<bool> {
    Ok(conn
        .query_row("SELECT cover IS NOT NULL FROM documents WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .unwrap_or(false))
}

fn recent_from_row(r: &Row) -> rusqlite::Result<Recent> {
    let path: String = r.get(1)?;
    Ok(Recent {
        id: r.get(0)?,
        name: file_name(&path),
        exists: Path::new(&path).exists(),
        path,
        kind: r.get(2)?,
        title: r.get(3)?,
        author: r.get(4)?,
        progress: r.get(5)?,
        pinned: r.get(6)?,
        last_opened: r.get(7)?,
        cover: r.get(8)?,
    })
}

const RECENT_COLUMNS: &str = "id, path, kind, title, author, progress, pinned, last_opened, cover";

/// The history: pinned documents first, then the most recently opened.
pub fn recent(conn: &Connection, limit: usize) -> Result<Vec<Recent>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {RECENT_COLUMNS} FROM documents WHERE in_history = 1 ORDER BY pinned DESC, last_opened DESC LIMIT ?1"
    ))?;
    let rows = stmt.query_map([limit as i64], recent_from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn get(conn: &Connection, id: i64) -> Result<Option<Recent>> {
    Ok(conn
        .query_row(&format!("SELECT {RECENT_COLUMNS} FROM documents WHERE id = ?1"), [id], recent_from_row)
        .optional()?)
}

pub fn set_pinned(conn: &Connection, id: i64, pinned: bool) -> Result<()> {
    conn.execute("UPDATE documents SET pinned = ?2 WHERE id = ?1", params![id, pinned])?;
    Ok(())
}

/// Takes a document out of the history. Its last position is kept.
pub fn forget(conn: &Connection, id: i64) -> Result<()> {
    conn.execute("UPDATE documents SET in_history = 0, pinned = 0 WHERE id = ?1", [id])?;
    Ok(())
}

/// Empties the history. Last positions are kept, so documents still reopen where they were left.
pub fn clear(conn: &Connection) -> Result<()> {
    conn.execute("UPDATE documents SET in_history = 0, pinned = 0", [])?;
    Ok(())
}

/// Points an entry at the file's new place, chosen by the user. Another entry already at that
/// path gives way, so the one with the history stays.
pub fn relocate(conn: &mut Connection, id: i64, f: &FileFacts) -> Result<()> {
    let tx = write_tx(conn)?;
    tx.execute("DELETE FROM documents WHERE path = ?1 AND id <> ?2", params![f.path, id])?;
    tx.execute(
        "UPDATE documents SET path = ?2, kind = ?3, size = ?4, modified = ?5, fingerprint = ?6 WHERE id = ?1",
        params![id, f.path, f.kind, f.size as i64, f.modified, f.fingerprint],
    )?;
    tx.commit()?;
    Ok(())
}
