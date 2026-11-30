//! Highlights and notes in books (EPUB and the other formats foliate-js reads). They are kept
//! here, by document, and never written into the book. A renamed or moved book keeps them,
//! since its history entry follows it (see documents.rs).

use crate::db::now_ms;
use crate::error::Result;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: i64,
    /// Where it is: an EPUB CFI range.
    pub cfi: String,
    pub color: String,
    /// The highlighted text.
    pub quote: String,
    pub note: Option<String>,
    pub chapter: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

pub fn list(conn: &Connection, document: i64) -> Result<Vec<Note>> {
    let mut stmt = conn.prepare(
        "SELECT id, cfi, color, quote, note, chapter, created_at, updated_at FROM book_annotations
         WHERE document_id = ?1 ORDER BY id",
    )?;
    let rows = stmt.query_map([document], |r| {
        Ok(Note {
            id: r.get(0)?,
            cfi: r.get(1)?,
            color: r.get(2)?,
            quote: r.get(3)?,
            note: r.get(4)?,
            chapter: r.get(5)?,
            created_at: r.get(6)?,
            updated_at: r.get(7)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn add(conn: &Connection, document: i64, cfi: &str, color: &str, quote: &str, chapter: Option<&str>, note: Option<&str>) -> Result<i64> {
    let now = now_ms();
    conn.execute(
        "INSERT INTO book_annotations (document_id, cfi, color, quote, note, chapter, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
        params![document, cfi, color, quote, note, chapter, now],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn update(conn: &Connection, id: i64, color: &str, note: Option<&str>) -> Result<()> {
    let note = note.map(str::trim).filter(|n| !n.is_empty());
    conn.execute(
        "UPDATE book_annotations SET color = ?2, note = ?3, updated_at = ?4 WHERE id = ?1",
        params![id, color, note, now_ms()],
    )?;
    Ok(())
}

pub fn delete(conn: &Connection, id: i64) -> Result<()> {
    conn.execute("DELETE FROM book_annotations WHERE id = ?1", [id])?;
    Ok(())
}
