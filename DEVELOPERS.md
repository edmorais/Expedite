# Expedite for developers

How to build Expedite and how it is put together. For what Expedite does, see the [README](README.md). For the design and the milestones, see [docs/PLAN.md](docs/PLAN.md).

## Stack

- **App shell:** Tauri 2, with a Rust backend in `src-tauri/` and a web UI shown in WebView2. No web server runs in release builds.
- **UI:** Svelte 5 and TypeScript, built with Vite. SvelteKit 3 in single-page mode (static adapter). SvelteKit's options are passed to its Vite plugin in `vite.config.js`; there is no `svelte.config.js`. Shared code is imported as `#lib/…` (with its `.ts` extension) and foliate-js as `#foliate/…`, through `imports` in `package.json`.
- **PDF:** [pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist) (Mozilla PDF.js): its `PDFViewer` component with Expedite's own toolbar (`src/lib/pdf/`). PDF.js loads on first use. Large files load by range: the UI asks the backend's `expedite` scheme (`src-tauri/src/files.rs`) for just the bytes PDF.js needs.
- **Books:** [foliate-js](https://github.com/johnfactotum/foliate-js) for EPUB, MOBI, AZW3, FB2, FBZ and CBZ (`src/lib/books/`). It has no releases, so `scripts/fetch-foliate.mjs` fetches it at a pinned commit into `vendor/foliate-js` and checks the files against a pinned SHA-256. Zip-based books are read by range, like PDFs. Books render in iframes, so the theme's colors and the bundled fonts are passed in as a style sheet (`src/lib/books/prefs.svelte.ts`).
- **Tabs and panes:** `src/lib/layout.svelte.ts` holds what is open where, and saves it (debounced) to the database's `session` table. The views are in `src/lib/workspace/`. Tabs are dragged with pointer events, because Tauri's handling of dropped files turns off HTML drag and drop inside the window on Windows.
- **History:** `src-tauri/src/db/documents.rs` keeps every document opened, found by path or, after a rename or move, by fingerprint (a hash of its first and last 64 KB and its size). It holds positions, pins, titles and covers; covers are JPEGs in `%LOCALAPPDATA%\Expedite\covers`, made in the UI the first time a document opens and served at `http://expedite.localhost/cover/<fingerprint>.jpg`. Opening a file also adds it to Windows' recent documents, which the taskbar jump list shows once Expedite is registered for that file type (M7).
- **Annotations:** PDFs use PDF.js's annotation editor; **Save** writes `saveDocument()`'s bytes into the file through a temporary file and a rename, after checking the file's modified time (`save_pdf`), then reopens it at the same place. Book highlights and notes are kept in the `book_annotations` table by history entry, drawn with foliate-js's overlayer, and exported as Markdown.
- **File types:** `src-tauri/src/assoc.rs` registers Expedite per user (HKEY_CURRENT_USER): in each type's "Open with" list and in Expedite's Capabilities for Windows' Default apps page, without taking any type over. The installer runs `expedite.exe --register-file-types-once` after a first install (PDF and EPUB) and `--unregister-file-types` on uninstall (`src-tauri/windows/hooks.nsh`). Set `EXPEDITE_REGISTRY_ROOT` to another key of HKEY_CURRENT_USER (such as `Software\ExpediteTry`) to try this without registering anything.
- **Updates:** Tauri's updater plugin checks `latest.json` on the latest GitHub release; updates must be signed with Expedite's key (public key in `tauri.conf.json`).
- **One instance:** `tauri-plugin-single-instance` hands files from a second launch to the running window (`files-waiting` event, `take_waiting_files` command).
- **Data:** SQLite through `rusqlite`, in `%APPDATA%\Expedite\expedite.db`. Migrations are in `src-tauri/src/db/migrations`.
- **Themes:** the color and type themes come from [Billy](https://github.com/edmorais/Billy) (`src/lib/theme.svelte.ts`).

## Requirements

- Node.js LTS
- Rust (stable, MSVC toolchain), installed with rustup
- Visual Studio 2022 Build Tools with the "Desktop development with C++" workload
- WebView2 Runtime (included in Windows 11)

## Setting up

```powershell
npm install
```

`npm run dev` and `npm run build` first copy PDF.js's data files (fonts, character maps, decoders, icons) into `static/pdfjs` with `scripts/copy-pdfjs.mjs`, and fetch foliate-js with `scripts/fetch-foliate.mjs` (only the first time, or when its pinned commit changes).

To update foliate-js, change `COMMIT` in `scripts/fetch-foliate.mjs`, run `node scripts/fetch-foliate.mjs --update` to print the new hash, read the changes upstream, and set `HASH`.

## Running

Run the app in development mode. This starts a Vite dev server for hot reload:

```powershell
npm run tauri dev
```

To work on the UI in a normal browser, run `npm run dev` and open http://localhost:1420. Outside Tauri there is no backend, so settings are kept in the browser's localStorage instead (`src/lib/api.ts`).

To open a document there, make test PDFs and pass one with `?open=`:

```powershell
node scripts/make-test-pdf.mjs test-files/sample.pdf 60
```

```powershell
node scripts/make-test-pdf.mjs test-files/huge.pdf 400 500
```

For test books (an EPUB with footnotes, an FB2, an FBZ and a comic):

```powershell
node scripts/make-test-books.mjs
```

Then open http://localhost:1420/?open=C:/path/to/Expedite/test-files/sample.pdf. Repeat `?open=` to open several files. The second PDF is 500 MB of unused padding around 400 pages, for checking that large files open as fast as small ones.

To try a build without touching your own settings, history and window placement, set `EXPEDITE_DATA_DIR` to an empty folder before starting Expedite:

```powershell
$env:EXPEDITE_DATA_DIR = "$env:TEMP\expedite-test"; npm run tauri dev
```

## Measuring speed

**Ctrl+Shift+D** shows how long each document took to show its first page. Expedite also writes these lines to standard error with `[timing]`, with the megabytes read from disk so far. To see them from a release build, start it from a terminal with a document:

```powershell
src-tauri\target\release\expedite.exe test-files\huge.pdf 2>&1 | Out-String -Stream
```

The targets are in [docs/PLAN.md](docs/PLAN.md), section 3.

## Testing

```powershell
cd src-tauri; cargo test
```

`scripts/e2e-annotations.mjs` checks annotating end to end in a release build: it highlights text in a PDF, saves it with Ctrl+S and checks the file, then highlights text in an EPUB and checks the database. It drives its own copy of Expedite through WebView2's remote debugging (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=…`), with its own data folder.

```powershell
node scripts/e2e-annotations.mjs
```

Type-check the UI with `npm run check`.

## Icons

`scripts/make-icons.mjs` draws the app icon (`src-tauri/icons/icon-source.svg`) and the mark used inside the app (`static/expedite-mark.svg`): a stack of books leaning forward with speed lines, in Billy's colors, on a deep-blue tile with Billy's gradient and emboss. After changing it:

```powershell
node scripts/make-icons.mjs
```

```powershell
npm run tauri icon src-tauri/icons/icon-source.svg
```

Then delete the `android` and `ios` folders that the second command also creates in `src-tauri/icons`, and copy `src-tauri/icons/32x32.png` to `static/favicon.png`.

`scripts/make-file-icons.mjs` draws the icons File Explorer shows for documents Expedite is registered for (`src-tauri/icons/filetypes/<format>.ico`): a page with the books and a label with the format in a 3×5 pixel font. Each size is drawn on its own so the type stays on whole pixels. The installer puts them in a `filetypes` folder next to `expedite.exe`.

```powershell
node scripts/make-file-icons.mjs
```

## Building

```powershell
npm run tauri build
```

The installer is written to `src-tauri/target/release/bundle/nsis/`. GitHub Actions builds it on every push to `main` (`.github/workflows/build.yml`) and keeps it as a downloadable artifact of the run.

## Releasing

Releases are signed for the updater. The private key is `%USERPROFILE%\.tauri\expedite.key` (no password), kept out of the repository; its contents are the repository secret `TAURI_SIGNING_PRIVATE_KEY`. Without that key, installed copies of Expedite cannot be updated, so keep a backup.

1. Set the new version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`.
2. Write the release notes in `docs/releases/<version>.md`, for the people who use Expedite. The first line is a one-sentence summary: Expedite shows it when it offers the update. The rest is a list of what is new, changed and fixed. `node scripts/release-notes.mjs <version>` shows the notes as the release will.
3. Commit, then tag the commit with the same version and push the tag:

```powershell
git tag v0.1.0
```

```powershell
git push origin v0.1.0
```

The Release workflow (`.github/workflows/release.yml`) checks that the tag matches the version and that the release notes exist, runs the checks, builds and signs Expedite, and publishes a GitHub Release with the notes, the installer and `latest.json`. Changing notes in `docs/releases` later puts them on releases already published (`.github/workflows/release-notes.yml`).

## License

Expedite is released under the [MIT License](LICENSE). The third-party software it includes is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
