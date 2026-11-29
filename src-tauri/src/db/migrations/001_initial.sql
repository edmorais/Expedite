-- The first schema. See docs/PLAN.md, section 5.

-- One row per file ever opened. The fingerprint (a hash of the first and last 64 KB, plus the
-- size) lets a renamed or moved file keep its position and annotations.
CREATE TABLE documents (
    id           INTEGER PRIMARY KEY,
    path         TEXT    NOT NULL UNIQUE,
    kind         TEXT    NOT NULL,          -- pdf, epub, mobi, azw3, fb2, fbz, cbz
    size         INTEGER NOT NULL,
    modified     INTEGER NOT NULL,          -- ms since the Unix epoch
    fingerprint  TEXT    NOT NULL,
    title        TEXT,
    author       TEXT,
    position     TEXT,                      -- JSON: page and offset, or CFI and fraction
    progress     REAL,                      -- 0..1
    cover        TEXT,                      -- file name in the covers cache
    pinned       INTEGER NOT NULL DEFAULT 0,
    in_history   INTEGER NOT NULL DEFAULT 1,
    first_opened INTEGER NOT NULL,
    last_opened  INTEGER NOT NULL
);

CREATE INDEX documents_fingerprint ON documents (fingerprint);
CREATE INDEX documents_last_opened ON documents (last_opened DESC);

-- Highlights and notes in EPUB and other books. The book file never changes.
CREATE TABLE book_annotations (
    id          INTEGER PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    cfi         TEXT    NOT NULL,
    color       TEXT    NOT NULL,
    quote       TEXT    NOT NULL,
    note        TEXT,
    chapter     TEXT,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

CREATE INDEX book_annotations_document ON book_annotations (document_id);

-- The open layout (panes, tabs, positions), as one JSON value.
CREATE TABLE session (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    layout     TEXT    NOT NULL,
    updated_at INTEGER NOT NULL
);

-- App-wide settings, as JSON values by key.
CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
