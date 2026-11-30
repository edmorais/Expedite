use expedite_lib::{db, files};

fn modified(path: &std::path::Path) -> i64 {
    std::fs::metadata(path).unwrap().modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}

#[test]
fn saves_over_the_original_and_leaves_no_temporary_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("doc.pdf");
    std::fs::write(&path, b"%PDF-1.7 old").unwrap();
    let outcome = files::save_replacing(&path, b"%PDF-1.7 new and longer", modified(&path), false).unwrap();
    assert!(outcome.saved && !outcome.changed_on_disk);
    assert_eq!(std::fs::read(&path).unwrap(), b"%PDF-1.7 new and longer");
    assert_eq!(outcome.size, 23);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1, "the temporary file is gone");
}

#[test]
fn does_not_overwrite_a_file_changed_on_disk_unless_forced() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("doc.pdf");
    std::fs::write(&path, b"%PDF-1.7 theirs").unwrap();
    let stale = modified(&path) - 5_000;
    let outcome = files::save_replacing(&path, b"%PDF-1.7 mine", stale, false).unwrap();
    assert!(!outcome.saved && outcome.changed_on_disk);
    assert_eq!(std::fs::read(&path).unwrap(), b"%PDF-1.7 theirs");
    let forced = files::save_replacing(&path, b"%PDF-1.7 mine", stale, true).unwrap();
    assert!(forced.saved);
    assert_eq!(std::fs::read(&path).unwrap(), b"%PDF-1.7 mine");
}

#[test]
fn notes_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let mut conn = db::open(&dir.path().join("expedite.db")).unwrap();
    let facts = db::documents::FileFacts { path: "C:/x/book.epub", kind: "epub", size: 1, modified: 1, fingerprint: "fp" };
    let doc = db::documents::opened(&mut conn, &facts, true).unwrap().id;
    let a = db::notes::add(&conn, doc, "epubcfi(/6/4!/4/2,/1:0,/1:5)", "yellow", "Hello", Some("Chapter 1"), None).unwrap();
    let b = db::notes::add(&conn, doc, "epubcfi(/6/6!/4/2,/1:0,/1:3)", "blue", "Bye", None, Some("why")).unwrap();
    db::notes::update(&conn, a, "green", Some("  a thought  ")).unwrap();
    db::notes::update(&conn, b, "blue", Some("   ")).unwrap();
    let notes = db::notes::list(&conn, doc).unwrap();
    assert_eq!(notes.len(), 2);
    assert_eq!((notes[0].color.as_str(), notes[0].note.as_deref()), ("green", Some("a thought")));
    assert_eq!(notes[1].note, None, "a blank note is no note");
    db::notes::delete(&conn, a).unwrap();
    assert_eq!(db::notes::list(&conn, doc).unwrap().len(), 1);
}
