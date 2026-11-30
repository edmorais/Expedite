use expedite_lib::files::{Registry, serve};
use tauri::http::{Request, StatusCode};

fn request(uri: &str, method: &str, range: Option<&str>) -> Request<Vec<u8>> {
    let mut b = Request::builder().uri(uri).method(method).header("Origin", "http://tauri.localhost");
    if let Some(r) = range {
        b = b.header("Range", r);
    }
    b.body(Vec::new()).unwrap()
}

fn setup() -> (tempfile::TempDir, Registry, u64) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Sample.PDF");
    let bytes: Vec<u8> = (0..=255u8).cycle().take(1000).collect();
    std::fs::write(&path, &bytes).unwrap();
    let registry = Registry::default();
    let file = registry.register(&path).unwrap();
    assert_eq!(file.kind, "pdf");
    assert_eq!(file.size, 1000);
    assert_eq!(file.name, "Sample.PDF");
    (dir, registry, file.id)
}

#[test]
fn serves_ranges_of_registered_files() {
    let (_dir, registry, id) = setup();
    let res = serve(&registry, &request(&format!("http://expedite.localhost/{id}"), "GET", Some("bytes=10-19")));
    assert_eq!(res.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(res.body(), &(10u8..20).collect::<Vec<_>>());
    assert_eq!(res.headers()["content-range"], "bytes 10-19/1000");
    assert_eq!(res.headers()["content-length"], "10");
    assert_eq!(res.headers()["accept-ranges"], "bytes");
    assert_eq!(res.headers()["access-control-allow-origin"], "http://tauri.localhost");
}

#[test]
fn serves_whole_files_and_heads() {
    let (_dir, registry, id) = setup();
    let res = serve(&registry, &request(&format!("http://expedite.localhost/{id}"), "GET", None));
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.body().len(), 1000);
    let res = serve(&registry, &request(&format!("http://expedite.localhost/{id}"), "HEAD", None));
    assert_eq!(res.status(), StatusCode::OK);
    assert!(res.body().is_empty());
    assert_eq!(res.headers()["content-length"], "1000");
}

#[test]
fn refuses_unknown_ids_and_bad_ranges() {
    let (_dir, registry, id) = setup();
    let res = serve(&registry, &request("http://expedite.localhost/999", "GET", None));
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    let res = serve(&registry, &request("http://expedite.localhost/..%2F..%2Fsecret", "GET", None));
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    let res = serve(&registry, &request(&format!("http://expedite.localhost/{id}"), "GET", Some("bytes=5000-")));
    assert_eq!(res.status(), StatusCode::RANGE_NOT_SATISFIABLE);
}

#[test]
fn same_file_gets_same_id_and_other_types_are_refused() {
    let (dir, registry, id) = setup();
    assert_eq!(registry.register(&dir.path().join("Sample.PDF")).unwrap().id, id);
    let txt = dir.path().join("notes.txt");
    std::fs::write(&txt, "x").unwrap();
    assert!(registry.register(&txt).is_err());
}

#[test]
fn documents_in_args_skips_the_program_and_other_arguments() {
    use expedite_lib::commands::documents_in_args;
    let cwd = std::path::Path::new(r"C:\work");
    let args = ["expedite.exe", "--flag", "book.EPUB", r"D:\docs\a.pdf", "notes.txt"].map(std::ffi::OsString::from);
    let paths = documents_in_args(args, cwd);
    assert_eq!(paths, vec![cwd.join("book.EPUB"), std::path::PathBuf::from(r"D:\docs\a.pdf")]);
}
