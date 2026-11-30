//! The open layout (panes, tabs and positions), saved whenever it changes so it comes back
//! when Expedite starts.

use crate::db::now_ms;
use crate::error::Result;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

pub fn load(conn: &Connection) -> Result<Option<Value>> {
    let layout: Option<String> = conn.query_row("SELECT layout FROM session WHERE id = 1", [], |r| r.get(0)).optional()?;
    Ok(layout.and_then(|l| serde_json::from_str(&l).ok()))
}

pub fn save(conn: &Connection, layout: &Value) -> Result<()> {
    conn.execute(
        "INSERT INTO session (id, layout, updated_at) VALUES (1, ?1, ?2)
         ON CONFLICT (id) DO UPDATE SET layout = excluded.layout, updated_at = excluded.updated_at",
        params![layout.to_string(), now_ms()],
    )?;
    Ok(())
}
