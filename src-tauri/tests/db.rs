use expedite_lib::db;
use serde_json::json;

#[test]
fn opens_and_migrates_a_new_database() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("nested").join("expedite.db");
    let conn = db::open(&path).unwrap();
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(version, db::schema_version());
    for table in ["documents", "book_annotations", "session", "settings"] {
        let n: i64 = conn
            .query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1", [table], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1, "missing table {table}");
    }
}

#[test]
fn reopening_keeps_data_and_does_not_migrate_again() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("expedite.db");
    {
        let conn = db::open(&path).unwrap();
        db::settings::set(&conn, "theme", &json!({ "colorTheme": "sage" })).unwrap();
    }
    let conn = db::open(&path).unwrap();
    assert_eq!(db::settings::get(&conn, "theme").unwrap(), Some(json!({ "colorTheme": "sage" })));
}

#[test]
fn settings_round_trip_and_overwrite() {
    let dir = tempfile::tempdir().unwrap();
    let conn = db::open(&dir.path().join("expedite.db")).unwrap();
    assert_eq!(db::settings::get(&conn, "display").unwrap(), None);
    db::settings::set(&conn, "display", &json!({ "textSize": 1.1 })).unwrap();
    db::settings::set(&conn, "display", &json!({ "textSize": 1.25 })).unwrap();
    db::settings::set(&conn, "theme", &json!({ "appearance": "dark" })).unwrap();
    assert_eq!(
        db::settings::get_all(&conn).unwrap(),
        json!({ "display": { "textSize": 1.25 }, "theme": { "appearance": "dark" } })
    );
}

#[test]
fn session_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let conn = db::open(&dir.path().join("expedite.db")).unwrap();
    assert_eq!(db::session::load(&conn).unwrap(), None);
    db::session::save(&conn, &json!({ "panes": [1] })).unwrap();
    db::session::save(&conn, &json!({ "panes": [1, 2] })).unwrap();
    assert_eq!(db::session::load(&conn).unwrap(), Some(json!({ "panes": [1, 2] })));
}
