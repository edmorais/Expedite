use expedite_lib::db::{self, documents::FileFacts};
use serde_json::json;

fn facts<'a>(path: &'a str, fingerprint: &'a str) -> FileFacts<'a> {
    FileFacts { path, kind: "pdf", size: 100, modified: 1, fingerprint }
}

fn setup() -> (tempfile::TempDir, rusqlite::Connection) {
    let dir = tempfile::tempdir().unwrap();
    let conn = db::open(&dir.path().join("expedite.db")).unwrap();
    (dir, conn)
}

#[test]
fn reopening_by_path_keeps_the_entry_and_position() {
    let (dir, mut conn) = setup();
    let path = dir.path().join("a.pdf");
    std::fs::write(&path, "x").unwrap();
    let p = path.to_string_lossy().into_owned();
    let first = db::documents::opened(&mut conn, &facts(&p, "f1"), true).unwrap();
    assert_eq!(first.position, None);
    db::documents::save_position(&conn, first.id, &json!({ "page": 7 }), Some(0.5)).unwrap();
    let again = db::documents::opened(&mut conn, &facts(&p, "f1-edited"), true).unwrap();
    assert_eq!(again.id, first.id);
    assert_eq!(again.position, Some(json!({ "page": 7 })));
}

#[test]
fn a_renamed_file_keeps_its_entry() {
    let (dir, mut conn) = setup();
    let old = dir.path().join("old.pdf").to_string_lossy().into_owned();
    // The old path does not exist on disk, as after a rename.
    let first = db::documents::opened(&mut conn, &facts(&old, "same"), true).unwrap();
    db::documents::save_position(&conn, first.id, &json!({ "page": 3 }), None).unwrap();
    let new = dir.path().join("new.pdf");
    std::fs::write(&new, "x").unwrap();
    let moved = db::documents::opened(&mut conn, &facts(&new.to_string_lossy(), "same"), true).unwrap();
    assert_eq!(moved.id, first.id);
    assert_eq!(moved.position, Some(json!({ "page": 3 })));
    let recent = db::documents::recent(&conn, 10).unwrap();
    assert_eq!(recent.len(), 1);
    assert_eq!(recent[0].name, "new.pdf");
}

#[test]
fn a_copy_gets_its_own_entry_starting_where_the_original_was() {
    let (dir, mut conn) = setup();
    let original = dir.path().join("book.pdf");
    let copy = dir.path().join("book (copy).pdf");
    std::fs::write(&original, "x").unwrap();
    std::fs::write(&copy, "x").unwrap();
    let a = db::documents::opened(&mut conn, &facts(&original.to_string_lossy(), "same"), true).unwrap();
    db::documents::save_position(&conn, a.id, &json!({ "page": 12 }), None).unwrap();
    db::documents::set_info(&conn, a.id, Some("A Title"), Some("")).unwrap();
    let b = db::documents::opened(&mut conn, &facts(&copy.to_string_lossy(), "same"), true).unwrap();
    assert_ne!(b.id, a.id);
    assert_eq!(b.position, Some(json!({ "page": 12 })));
    assert_eq!(db::documents::get(&conn, b.id).unwrap().unwrap().title.as_deref(), Some("A Title"));
}

#[test]
fn history_order_pins_and_forgetting() {
    let (dir, mut conn) = setup();
    let mut ids = Vec::new();
    for (i, name) in ["one.pdf", "two.pdf", "three.pdf"].iter().enumerate() {
        let p = dir.path().join(name);
        std::fs::write(&p, "x").unwrap();
        ids.push(db::documents::opened(&mut conn, &facts(&p.to_string_lossy(), &format!("fp{i}")), true).unwrap().id);
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    let names = |conn: &rusqlite::Connection| db::documents::recent(conn, 10).unwrap().into_iter().map(|r| r.name).collect::<Vec<_>>();
    assert_eq!(names(&conn), ["three.pdf", "two.pdf", "one.pdf"]);
    db::documents::set_pinned(&conn, ids[0], true).unwrap();
    assert_eq!(names(&conn), ["one.pdf", "three.pdf", "two.pdf"]);
    db::documents::forget(&conn, ids[1]).unwrap();
    assert_eq!(names(&conn), ["one.pdf", "three.pdf"]);
    // Restoring a tab at start does not bring a forgotten file back into the history.
    let two = dir.path().join("two.pdf");
    db::documents::opened(&mut conn, &facts(&two.to_string_lossy(), "fp1"), false).unwrap();
    assert_eq!(names(&conn), ["one.pdf", "three.pdf"]);
    db::documents::clear(&conn).unwrap();
    assert!(names(&conn).is_empty());
}

#[test]
fn relocating_points_the_entry_at_the_new_file() {
    let (dir, mut conn) = setup();
    let gone = dir.path().join("gone.pdf").to_string_lossy().into_owned();
    let a = db::documents::opened(&mut conn, &facts(&gone, "old"), true).unwrap();
    assert!(!db::documents::get(&conn, a.id).unwrap().unwrap().exists);
    let found = dir.path().join("found.pdf");
    std::fs::write(&found, "x").unwrap();
    // Another entry already at the new path gives way.
    let other = db::documents::opened(&mut conn, &facts(&found.to_string_lossy(), "new"), false).unwrap();
    db::documents::relocate(&mut conn, a.id, &facts(&found.to_string_lossy(), "new")).unwrap();
    let entry = db::documents::get(&conn, a.id).unwrap().unwrap();
    assert!(entry.exists);
    assert_eq!(entry.name, "found.pdf");
    assert!(db::documents::get(&conn, other.id).unwrap().is_none());
}
