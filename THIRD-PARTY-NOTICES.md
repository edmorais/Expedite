# Third-party software in Expedite

Expedite is released under the [MIT License](LICENSE). It includes and builds on the work below. Their full license texts are installed with Expedite, in its `licenses` folder, and are in this repository under [src-tauri/licenses](src-tauri/licenses).

## Included in the app

| Software | What Expedite uses it for | License |
|---|---|---|
| [PDF.js](https://github.com/mozilla/pdf.js) by Mozilla | Reading and annotating PDFs | Apache License 2.0 (`licenses/pdfjs-LICENSE.txt`) |
| [foliate-js](https://github.com/johnfactotum/foliate-js) by John Factotum | Reading EPUB, MOBI, AZW3, FB2 and CBZ books | MIT License (`licenses/foliate-js-LICENSE.txt`) |
| [zip.js](https://github.com/gildas-lormeau/zip.js) by Gildas Lormeau, included in foliate-js | Reading zip-based books | BSD 3-Clause License |
| [fflate](https://github.com/101arrowz/fflate), included in foliate-js | Fonts in Kindle books | MIT License |
| [Inter](https://github.com/rsms/inter) | The Clean type theme | SIL Open Font License 1.1 (`licenses/fonts/inter-OFL.txt`) |
| [Literata](https://github.com/googlefonts/literata) | The Bookish type theme | SIL Open Font License 1.1 (`licenses/fonts/literata-OFL.txt`) |
| [Source Sans 3](https://github.com/adobe-fonts/source-sans) | The Bookish type theme | SIL Open Font License 1.1 (`licenses/fonts/source-sans-3-OFL.txt`) |
| [Fraunces](https://github.com/undercasetype/Fraunces) | The Editorial type theme | SIL Open Font License 1.1 (`licenses/fonts/fraunces-OFL.txt`) |
| [IBM Plex Sans](https://github.com/IBM/plex) | The Editorial type theme | SIL Open Font License 1.1 (`licenses/fonts/ibm-plex-sans-OFL.txt`) |
| [SQLite](https://sqlite.org), through rusqlite | Expedite's database | Public domain |

The fonts are packaged by [Fontsource](https://fontsource.org).

## Libraries Expedite is built with

These are compiled into Expedite. Each is under a permissive license (MIT, Apache 2.0, or both):

- [Tauri](https://tauri.app) and its opener, window-state, single-instance, updater and process plugins; [rfd](https://github.com/PolyMeilex/rfd) for dialogs; [winreg](https://github.com/gentoo90/winreg-rs) and [windows-sys](https://github.com/microsoft/windows-rs) for Windows integration; [xxhash-rust](https://github.com/DoumanAsh/xxhash-rust) (BSL 1.0) for fingerprints
- [Svelte](https://svelte.dev) and [SvelteKit](https://svelte.dev/docs/kit)
- [rusqlite](https://github.com/rusqlite/rusqlite), [serde](https://serde.rs) and [thiserror](https://github.com/dtolnay/thiserror)

The complete list of Rust crates, with their licenses, is in `src-tauri/Cargo.lock`. The npm packages are in `package-lock.json`.
