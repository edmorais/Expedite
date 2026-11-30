# Expedite: project plan

Expedite is a fast PDF and EPUB reader for Windows. It opens documents in tabs, shows two or three documents side by side, and remembers where you stopped. It shares its stack and its look with [Billy](https://github.com/edmorais/Billy).

Status: agreed. M0 to M7 are built; the first release is v0.1.0.

## 1. Goals

1. Open PDF and EPUB files fast, in tabs.
2. Split the window into 2 or 3 panes, each with its own tabs, to read documents side by side.
3. Keep a history of recent files, and reopen each file where you stopped.
4. Let Windows open PDF and EPUB files (and, as an option, the other e-book formats Expedite reads) in Expedite.
5. Light, dark or system mode, with Billy's color and font themes.
6. Search inside a document, and show its outline (table of contents).
7. Optionally scroll panes together.
8. Annotate PDFs and save the annotations into the file or a copy. Highlight and add notes to EPUBs without changing the file.

Since the first release: full-screen presentation (Ctrl+L) and printing PDFs, with their annotations, through the system print dialog.

Out of scope for the first version: a library or folder browser (that is Billy's job), printing EPUBs, editing PDF pages (reorder, delete, merge), cloud sync, text-to-speech, and languages other than English.

## 2. Decisions

| Topic | Decision |
|---|---|
| App shell | Tauri 2: a native Windows app with a Rust backend and a web UI in WebView2. No web server in release builds. |
| UI | Svelte 5 and TypeScript, built with Vite. SvelteKit in single-page mode (static adapter), as in Billy. |
| PDF | `pdfjs-dist` (Mozilla PDF.js). Expedite uses its `PDFViewer` component with its own toolbar, not the full Firefox viewer app. The component includes PDF.js's annotation editor and `saveDocument()`. |
| EPUB and other e-books | [foliate-js](https://github.com/johnfactotum/foliate-js) (MIT), vendored at a pinned commit. It also reads MOBI, AZW3 (KF8), FB2, FBZ and CBZ. |
| File access | A custom URI scheme served by the Rust backend, with HTTP range requests. PDF.js streams only the parts of the file it needs. File bytes never go through JSON IPC. |
| Database | SQLite through `rusqlite`, in `%APPDATA%\Expedite\expedite.db`. |
| Windows | One main window. Opening a file while Expedite runs adds a tab to that window (`tauri-plugin-single-instance`). |
| Layout | 1, 2 or 3 panes side by side. Each pane has its own tab strip. Tabs can be dragged within and between panes. |
| Session | Open panes, tabs and positions come back when Expedite starts. |
| PDF annotations | Edited with PDF.js's editor (highlight, free text, ink, stamp/image). **Save** writes them into the original file; **Save a copy…** writes a new file. Closing a tab with unsaved annotations asks first. |
| EPUB annotations | Highlights and notes are kept in Expedite's database, keyed to the book and stored as EPUB CFI ranges. The book file never changes. Export as Markdown. |
| Look | Light, dark or follow Windows. Billy's twelve color themes and its font themes, including any installed font. |
| Pages in dark mode | A setting: keep original pages, invert PDF pages (with images kept as they are), or tint pages to the theme. EPUB text always uses the theme's page colors. |
| File types | The installer registers `.pdf` and `.epub` on a first install, in their "Open with" lists and Windows' Default apps page, without taking either over. Settings can also register `.mobi`, `.azw3`, `.fb2`, `.fbz` and `.cbz`, or remove any. Windows does not let an app make itself the default, so Settings has a button that opens the Windows Default apps page. Uninstalling removes every registration. |
| Release | Per-user NSIS installer on GitHub Releases, built by GitHub Actions. The Tauri updater checks once a day and asks before installing. A setting turns this off. |
| Language | English only. |

## 3. Speed

"Very fast" is the main promise, so these are targets, measured on a mid-range laptop with an SSD in release builds:

| Moment | Target |
|---|---|
| Double-click a file in File Explorer, Expedite not running, until the first page shows | under 1 s |
| Same, with Expedite already running | under 300 ms |
| Switch tabs | under 50 ms, no re-render of the visible page |
| Open a 500 MB PDF | first page as fast as a small one (range requests, no full read) |
| Memory with 20 tabs open | under 1 GB |

How:

- **Small start.** The window shows the app shell first, then loads PDF.js and foliate-js only when the first document needs them. The PDF.js worker starts once and every PDF tab shares it.
- **Stream, don't copy.** The custom scheme serves byte ranges straight from disk. PDF.js asks for the first and last parts of a PDF and fetches the rest on demand.
- **Render only what is visible.** PDF.js already renders only visible pages. Hidden tabs keep their document open but drop rendered pages after a short time. Tabs not shown for a long time unload completely and reload on demand at their saved position.
- **Restore lazily.** On start, only the visible tab of each pane loads. Other restored tabs load when you select them.
- **Measure.** A debug overlay shows timings for start, open and first paint, so every milestone can be checked against the targets.

## 4. Architecture

```
┌─────────────────────────── WebView2 (Svelte) ───────────────────────────┐
│  Title bar · Panes (1–3) · Tab strips · Toolbar · Sidebar (outline,     │
│  search, annotations) · Start page (recent files) · Settings            │
│                                                                         │
│  PdfView ── pdfjs-dist PDFViewer + annotation editor + find controller  │
│  BookView ─ foliate-js <foliate-view> (EPUB, MOBI, AZW3, FB2, CBZ)       │
└──────────────┬──────────────────────────────────┬───────────────────────┘
               │ invoke() commands                 │ expedite:// range requests
┌──────────────┴──────────────────────────────────┴───────────────────────┐
│  Rust (Tauri 2)                                                         │
│  commands.rs  recent files, positions, session, settings, annotations   │
│  files.rs     custom scheme with Range support, safe save (temp+rename)  │
│  assoc.rs     per-user file type registration (HKCU\Software\Classes)   │
│  instance.rs  single instance, forwards file paths to the window        │
│  db/          SQLite and migrations                                     │
└─────────────────────────────────────────────────────────────────────────┘
```

Each tab has one **document view**: `PdfView` or `BookView`. Both answer the same small interface, so tabs, panes, the toolbar and synced scrolling do not care which kind of file they hold:

```ts
interface DocumentView {
  open(source: FileRef, at?: Position): Promise<void>;
  position(): Position;          // page + offset for PDF, CFI + fraction for books
  goTo(at: Position): void;
  progress(): number;            // 0..1, used by synced scrolling
  scrollBy(delta: number): void; // used by synced scrolling
  outline(): Promise<OutlineItem[]>;
  search(query: string, opts: SearchOptions): AsyncIterable<SearchHit>;
  zoom: ZoomState;               // fit width, fit page, percent; font size for books
  suspend(): void;               // drop rendered pages
  close(): Promise<boolean>;     // false when the user cancels (unsaved changes)
}
```

## 5. Data model

SQLite, in `%APPDATA%\Expedite\expedite.db`:

| Table | Holds |
|---|---|
| `documents` | One row per file ever opened: path, kind (pdf/epub/…), size, modified time, a fingerprint (hash of the first and last 64 KB plus size), title, author, last opened, last position, a small cover image. The fingerprint lets a renamed or moved file keep its position when it is opened again. |
| `book_annotations` | EPUB and other book highlights and notes: document, CFI range, color, quoted text, note, created and changed times. |
| `session` | The open layout: panes, their widths, their tabs in order, the active tab of each pane. Saved as JSON whenever it changes. |
| `settings` | Key/value settings: mode, color theme, font theme, page mode for dark, book typography, file types, updates. |

PDF annotations live in the PDF itself once saved, so they need no table.

Covers for the start page are small JPEGs in `%LOCALAPPDATA%\Expedite\covers`, made in the front end (the first PDF page through PDF.js, the book cover through foliate-js) the first time a file opens.

## 6. Features in detail

### 6.1 Tabs and panes

- **Ctrl+T** or **Ctrl+O** opens a file into the active pane. Dropping files on a pane opens them there.
- **Ctrl+W** closes a tab. **Ctrl+Shift+T** reopens the last closed tab. **Ctrl+Tab** / **Ctrl+Shift+Tab** move between tabs; **Ctrl+1…9** jump to a tab.
- **Split right** (Ctrl+\\) adds a pane, up to 3. Dragging a tab to a pane's edge splits too. Closing the last tab of a pane removes the pane.
- Panes have draggable dividers. Double-clicking a divider makes the panes equal.
- The same file can be open in two panes (for example, to look at notes at the end of a book while reading). Each view keeps its own position.
- **Ctrl+Alt+1/2/3** focuses a pane.

### 6.2 Start page and recent files

- A new tab without a file shows the start page: recent files with covers, title, kind and when they were last opened, plus **Open file…**.
- Search recent files by name or title. Pin files to the top. Remove a file from the history; **Clear history** removes all.
- Missing files show as missing, with **Locate…** and **Remove**.
- The Windows taskbar jump list shows recent files.

### 6.3 PDF reading

- Continuous scroll or single page; one page or two pages side by side (with an option for a cover page on its own).
- Fit width, fit page, and zoom with **Ctrl+wheel**, **Ctrl+=** and **Ctrl+-**. Rotate.
- Page number box, Home/End, PageUp/PageDown. Thumbnails in the sidebar.
- Outline in the sidebar, from the PDF's bookmarks. Links inside the PDF work; external links open in the default browser after a check.
- **Ctrl+F**: find with match case, whole words, all matches highlighted, and a hit count (PDF.js `PDFFindController`).
- Text selection and copy. PDF forms can be filled and saved.

### 6.4 EPUB and other books

- Paginated (one or two columns) or scrolled.
- Book typography: font (theme font, the book's own, or any installed font), size, line height, margins, justification, hyphenation.
- Outline from the book's table of contents. Progress bar with chapter marks and a location shown as a percentage.
- **Ctrl+F**: search through the whole book, with results listed by chapter.
- Footnotes open in a pop-up.
- Fixed-layout EPUBs and CBZ comics show as pages, like PDFs.

### 6.5 Annotations

PDF:

- Tools: highlight, free text, ink, and image/stamp, with PDF.js's own editor layer. Colors come from a small palette that matches the theme.
- **Ctrl+S** saves into the original file. Expedite writes a temporary file next to it and then replaces the original, so a crash never leaves a half-written PDF. If the file changed on disk since it opened, Expedite asks before overwriting.
- **Save a copy…** (Ctrl+Shift+S) writes the annotated PDF to a new file.
- A dot on the tab shows unsaved changes. Closing the tab, the pane or the app asks first.
- The Notes panel, on the right, lists the annotations in the document, and clicking one goes to it.

Books:

- Select text to highlight it in one of four colors, or to add a note.
- The Notes panel, on the right, lists highlights and notes. Click to go there; edit or delete them.
- **Export notes…** writes Markdown: the book's title and author, then each highlight as a quote with its chapter and note.
- Annotations follow the book through its fingerprint, so they survive a rename or move.

### 6.6 Synced scrolling

- A link button on the first pane's tab strip links all panes; the pane in use leads. While linked, scrolling or turning a page in one pane moves the others.
- Two modes: **by page** (each pane moves by the same number of pages, from where it stood when you linked them), the default when all panes hold PDFs; and **by position** (each pane moves to the same fraction through its document), the default when a book is involved.
- Linking stops when you close a pane or unlock it.

### 6.7 Themes

- Mode: light, dark or follow Windows.
- Color themes from Billy: Oak, Slate, Sage, Ink, Plum, Harbour, Dusk, Ember, Saffron, Olive, Indigo and Midnight. Each has a light and a dark palette. Expedite reuses Billy's `theme.svelte.ts` almost unchanged.
- Font themes from Billy (bundled Inter, IBM Plex Sans, Source Sans 3, Literata, Fraunces), plus any installed font for the interface and for books.
- Pages in dark mode (PDF), in **Settings → Reading**: **Theme colors** (the default: PDF.js draws text and background in the theme's colors with its `pageColors` option, and images keep theirs), **Invert** (a CSS filter on the page canvas that inverts lightness and keeps hue; images invert too, since PDF.js does not mark them on the canvas), or **Original**. Books always use the theme's page colors, with an optional sepia page in light mode.

### 6.8 Opening files from Windows

- Command line: `Expedite.exe file1.pdf file2.epub …` opens each file in a tab. A second launch forwards its files to the running window and exits.
- The NSIS installer registers `.pdf` and `.epub` per user (Tauri's `fileAssociations`), with Expedite's icons, so they appear under **Open with**.
- **Settings → File types** has a checkbox for each type: PDF, EPUB, MOBI, AZW3, FB2, FBZ, CBZ. Checking one writes the per-user registry keys under `HKCU\Software\Classes` (no administrator rights) and tells File Explorer about the change. **Make Expedite the default…** opens the Windows Default apps page for Expedite.
- Uninstalling removes the registrations.

### 6.9 Updates

As in Billy: the Tauri updater checks GitHub Releases once a day, shows the release notes and asks before installing. **Settings → Updates** turns this off or checks now.

## 7. Project layout

```
docs/PLAN.md
scripts/fetch-pdfjs.ps1        pinned pdfjs-dist check (SHA-256), if not from npm
scripts/fetch-foliate.ps1      pinned foliate-js commit, checked by hash
src/                           Svelte UI
  lib/layout/                  panes, tab strips, drag and drop, session
  lib/views/PdfView.svelte     pdfjs-dist PDFViewer wrapper
  lib/views/BookView.svelte    foliate-js wrapper
  lib/views/document.ts        the DocumentView interface
  lib/sync.svelte.ts           synced scrolling
  lib/theme.svelte.ts          from Billy
  lib/components/              title bar, toolbar, sidebar, start page, settings
src-tauri/                     Rust backend
  src/files.rs                 expedite:// scheme with Range, safe save
  src/assoc.rs                 file type registration
  src/db/                      SQLite and migrations
vendor/foliate-js/             pinned copy (fetched, not edited)
```

## 8. Milestones

Each milestone ends with a build you can run and the speed targets checked where they apply.

| # | Milestone | Done when |
|---|---|---|
| M0 | **Skeleton** | Tauri 2 + Svelte 5 app with a custom title bar, Billy's themes and fonts, settings for mode and themes, SQLite set up, CI building an installer. |
| M1 | **PDF reading** | One PDF opens through the `expedite://` range scheme and reads well: scroll modes, zoom, page navigation, outline, thumbnails, find. Open speed meets the targets. |
| M2 | **Tabs and panes** | Tabs, 2 and 3 panes, drag and drop, keyboard shortcuts, single instance, command-line files, session restore, tab suspend and unload. |
| M3 | **Books** | foliate-js view for EPUB, MOBI, AZW3, FB2, FBZ and CBZ: paginated and scrolled, typography, outline, progress, search, footnotes. |
| M4 | **History** | Start page with covers, recent files, pins, missing files, positions restored by fingerprint, jump list. |
| M5 | **Annotations** | PDF editing with Save, Save a copy and unsaved-changes prompts; book highlights and notes with Markdown export. |
| M6 | **Dark pages and synced scrolling** | The three page modes for dark, and linked panes by page and by position. |
| M7 | **Windows integration and release** | File type registration (installer and Settings), Default apps button, updater, signed-off README, first release on GitHub. |

## 9. Risks and notes

- **PDF.js editor without the viewer app.** The annotation editor is designed around the full viewer. Using it from the `PDFViewer` component needs some of the app's wiring (editor UI manager, toolbar events). This is checked first, in a spike at the start of M1. If it is too fragile, Expedite falls back to the prebuilt viewer in an iframe for PDFs only; the rest of the plan stays the same.
- **foliate-js is not on npm** and has no releases. Expedite vendors a pinned commit and records it in `THIRD-PARTY-NOTICES.md`. Updating it is a deliberate step.
- **Memory with many tabs.** Each PDF tab holds a PDF.js document. The suspend and unload rules in section 3 keep this down; M2 measures it with 20 tabs.
- **Saving into the original.** Writing a PDF the user may also have open elsewhere can fail or clash. Expedite uses temp + replace, checks the file's modified time first, and shows a clear message if Windows blocks the write.
- **Invert mode** can make some images and diagrams look wrong. It is a choice, not the default.
- **DRM.** Expedite does not open DRM-protected books. It says so clearly when it meets one.
- **WebView2** is required, as for Billy.

## 10. Open questions

1. Should **Ctrl+S** write into the original PDF straight away, or should Expedite (like Billy) keep annotations in its own folder by default and write to the original only on request? This plan assumes straight into the original, as most PDF readers do.
2. Should a second window (tear a tab out into its own window) be in the first version, or later?
3. Is a portable `.zip` build wanted alongside the installer?
