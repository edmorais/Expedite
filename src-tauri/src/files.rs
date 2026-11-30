//! Serves open documents to the UI over the `expedite` URI scheme, with HTTP range requests.
//!
//! On Windows the UI fetches `http://expedite.localhost/<id>`. PDF.js asks for the parts of a
//! PDF it needs with `Range` headers, so even a very large file opens without being read whole,
//! and file bytes never pass through JSON IPC.
//!
//! Only files the user opened (through the Open dialog, a drop or the command line) are served.
//! Each gets a numeric id from `register`; the scheme refuses every other id.

use crate::error::{Error, Result};
use serde::Serialize;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::http::{Request, Response, StatusCode, header};

/// File types Expedite opens, by extension.
pub const KINDS: &[&str] = &["pdf", "epub", "mobi", "azw3", "fb2", "fbz", "cbz"];

/// The kind of document at `path`, from its extension, if Expedite reads it.
pub fn kind_of(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    KINDS.iter().copied().find(|k| *k == ext)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFile {
    pub id: u64,
    pub path: String,
    pub name: String,
    pub kind: &'static str,
    pub size: u64,
    /// Last modified, in ms since the Unix epoch.
    pub modified: i64,
}

/// The files the UI may read, by id.
#[derive(Default)]
pub struct Registry {
    inner: Mutex<RegistryInner>,
    /// Bytes served since Expedite started, to check that large files load by range.
    served: AtomicU64,
}

#[derive(Default)]
struct RegistryInner {
    next: u64,
    by_id: HashMap<u64, PathBuf>,
    by_path: HashMap<PathBuf, u64>,
}

impl Registry {
    /// Lets the UI read `path`. Opening the same file again gives the same id.
    pub fn register(&self, path: &Path) -> Result<OpenedFile> {
        let path = std::fs::canonicalize(path).map_err(|e| Error::msg(format!("Cannot open {}: {e}", path.display())))?;
        let path = dunce_simplify(path);
        let kind = kind_of(&path).ok_or_else(|| Error::msg(format!("Expedite cannot open this kind of file: {}", path.display())))?;
        let meta = std::fs::metadata(&path)?;
        if !meta.is_file() {
            return Err(Error::msg(format!("Not a file: {}", path.display())));
        }
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let mut inner = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let id = match inner.by_path.get(&path) {
            Some(id) => *id,
            None => {
                inner.next += 1;
                let id = inner.next;
                inner.by_id.insert(id, path.clone());
                inner.by_path.insert(path.clone(), id);
                id
            }
        };
        Ok(OpenedFile {
            id,
            name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            path: path.to_string_lossy().into_owned(),
            kind,
            size: meta.len(),
            modified,
        })
    }

    /// Bytes served so far.
    pub fn served(&self) -> u64 {
        self.served.load(Ordering::Relaxed)
    }

    pub fn path(&self, id: u64) -> Option<PathBuf> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner()).by_id.get(&id).cloned()
    }
}

/// `canonicalize` on Windows gives `\\?\C:\…` paths. Plain `C:\…` is what people expect to see,
/// and it works everywhere when the path is short enough.
fn dunce_simplify(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        if rest.len() < 260 && rest.as_bytes().get(1) == Some(&b':') {
            return PathBuf::from(rest);
        }
    }
    path
}

/// Bytes read from each end of a file for its fingerprint.
const PRINT_SPAN: u64 = 64 * 1024;

/// A file's fingerprint: a hash of its first and last 64 KB and its size. It is quick to make
/// for any size of file, and lets Expedite recognize a file that was renamed or moved.
pub fn fingerprint(path: &Path) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let mut hasher = xxhash_rust::xxh3::Xxh3::new();
    hasher.update(&size.to_le_bytes());
    let mut buf = vec![0u8; PRINT_SPAN.min(size) as usize];
    file.read_exact(&mut buf)?;
    hasher.update(&buf);
    if size > PRINT_SPAN {
        let start = size.saturating_sub(PRINT_SPAN).max(PRINT_SPAN);
        let mut tail = vec![0u8; (size - start) as usize];
        file.seek(SeekFrom::Start(start))?;
        file.read_exact(&mut tail)?;
        hasher.update(&tail);
    }
    Ok(format!("{:032x}", hasher.digest128()))
}

/// Whether `name` is a cover file name Expedite makes: a fingerprint and ".jpg".
pub fn is_cover_name(name: &str) -> bool {
    name.strip_suffix(".jpg").is_some_and(|stem| stem.len() == 32 && stem.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// A byte range to send, both ends included.
#[derive(Debug, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}

/// Reads a single-range `Range` header (`bytes=a-b`, `bytes=a-` or `bytes=-n`).
/// `None` means "send the whole file"; `Err` means the range cannot be satisfied.
pub fn parse_range(header: Option<&str>, size: u64) -> std::result::Result<Option<ByteRange>, ()> {
    let Some(value) = header else { return Ok(None) };
    let Some(spec) = value.trim().strip_prefix("bytes=") else { return Ok(None) };
    // Several ranges are allowed by HTTP but PDF.js never asks for them; send the whole file.
    if spec.contains(',') {
        return Ok(None);
    }
    let (a, b) = spec.split_once('-').ok_or(())?;
    let (a, b) = (a.trim(), b.trim());
    let range = if a.is_empty() {
        let n: u64 = b.parse().map_err(|_| ())?;
        if n == 0 || size == 0 {
            return Err(());
        }
        ByteRange { start: size.saturating_sub(n), end: size - 1 }
    } else {
        let start: u64 = a.parse().map_err(|_| ())?;
        let end = if b.is_empty() { size.saturating_sub(1) } else { b.parse::<u64>().map_err(|_| ())?.min(size.saturating_sub(1)) };
        if start >= size || end < start {
            return Err(());
        }
        ByteRange { start, end }
    };
    Ok(Some(range))
}

/// Answers one request to the `expedite` scheme: `/<id>` for an open document's bytes, or
/// `/cover/<fingerprint>.jpg` for a cover from `covers`.
pub fn serve(registry: &Registry, covers: &Path, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let origin = request.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()).unwrap_or("*").to_string();
    let base = || {
        Response::builder()
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.as_str())
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Accept-Ranges, Content-Range, Content-Length")
            .header(header::VARY, "Origin")
            .header(header::CACHE_CONTROL, "no-store")
    };
    let fail = |status: StatusCode, message: &str| {
        base().status(status).header(header::CONTENT_TYPE, "text/plain").body(message.as_bytes().to_vec()).unwrap()
    };

    if request.method() == "OPTIONS" {
        return base().status(StatusCode::NO_CONTENT).body(Vec::new()).unwrap();
    }

    if let Some(name) = request.uri().path().strip_prefix("/cover/") {
        if !is_cover_name(name) {
            return fail(StatusCode::NOT_FOUND, "No such cover");
        }
        return match std::fs::read(covers.join(name)) {
            Ok(bytes) => base()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "image/jpeg")
                .header(header::CACHE_CONTROL, "max-age=31536000, immutable")
                .body(bytes)
                .unwrap(),
            Err(_) => fail(StatusCode::NOT_FOUND, "No such cover"),
        };
    }

    let id = request.uri().path().trim_start_matches('/').split('/').next().and_then(|s| s.parse::<u64>().ok());
    let Some(path) = id.and_then(|id| registry.path(id)) else {
        return fail(StatusCode::NOT_FOUND, "Not an open document");
    };
    let mut file = match File::open(&path) {
        Ok(f) => f,
        Err(e) => return fail(StatusCode::NOT_FOUND, &e.to_string()),
    };
    let size = match file.metadata() {
        Ok(m) => m.len(),
        Err(e) => return fail(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    };
    let content_type = match kind_of(&path) {
        Some("pdf") => "application/pdf",
        Some("epub") => "application/epub+zip",
        _ => "application/octet-stream",
    };
    let head = request.method() == "HEAD";
    let range_header = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok());

    let range = match parse_range(range_header, size) {
        Ok(r) => r,
        Err(()) => {
            return base()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                .body(Vec::new())
                .unwrap();
        }
    };

    let (status, start, len) = match &range {
        Some(r) => (StatusCode::PARTIAL_CONTENT, r.start, r.end - r.start + 1),
        None => (StatusCode::OK, 0, size),
    };
    let mut body = Vec::new();
    if !head {
        registry.served.fetch_add(len, Ordering::Relaxed);
        body = vec![0u8; len as usize];
        if let Err(e) = file.seek(SeekFrom::Start(start)).and_then(|_| file.read_exact(&mut body)) {
            return fail(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string());
        }
    }
    let mut builder = base()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, len.to_string());
    if let Some(r) = &range {
        builder = builder.header(header::CONTENT_RANGE, format!("bytes {}-{}/{size}", r.start, r.end));
    }
    builder.body(body).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range(None, 100), Ok(None));
        assert_eq!(parse_range(Some("bytes=0-9"), 100), Ok(Some(ByteRange { start: 0, end: 9 })));
        assert_eq!(parse_range(Some("bytes=90-"), 100), Ok(Some(ByteRange { start: 90, end: 99 })));
        assert_eq!(parse_range(Some("bytes=-10"), 100), Ok(Some(ByteRange { start: 90, end: 99 })));
        assert_eq!(parse_range(Some("bytes=50-500"), 100), Ok(Some(ByteRange { start: 50, end: 99 })));
        assert_eq!(parse_range(Some("bytes=100-"), 100), Err(()));
        assert_eq!(parse_range(Some("bytes=9-3"), 100), Err(()));
        assert_eq!(parse_range(Some("bytes=0-1,5-6"), 100), Ok(None));
    }
}

/// What happened when saving a document.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutcome {
    pub saved: bool,
    /// The file changed on disk since it was opened (or last saved), so nothing was written.
    pub changed_on_disk: bool,
    pub size: u64,
    pub modified: i64,
}

fn modified_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Writes `bytes` to `path` safely: first to a temporary file beside it, then in its place, so
/// a crash never leaves a half-written file. Unless `force`, does nothing when the file on disk
/// was modified at another time than `expected_modified`.
pub fn save_replacing(path: &Path, bytes: &[u8], expected_modified: i64, force: bool) -> Result<SaveOutcome> {
    let meta = std::fs::metadata(path)?;
    let current = modified_ms(&meta);
    if !force && current != expected_modified {
        return Ok(SaveOutcome { saved: false, changed_on_disk: true, size: meta.len(), modified: current });
    }
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let temp = path.with_file_name(format!(".{name}.expedite-saving"));
    let result = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut file = File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        // On Windows, rename replaces the existing file.
        std::fs::rename(&temp, path)
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_file(&temp);
        return Err(Error::msg(format!("Could not save {name}: {e}")));
    }
    let meta = std::fs::metadata(path)?;
    Ok(SaveOutcome { saved: true, changed_on_disk: false, size: meta.len(), modified: modified_ms(&meta) })
}

/// Writes a new file (for Save a copy and exported notes), safely as above.
pub fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    if path.exists() {
        let modified = modified_ms(&std::fs::metadata(path)?);
        save_replacing(path, bytes, modified, true)?;
    } else {
        std::fs::write(path, bytes)?;
    }
    Ok(())
}
