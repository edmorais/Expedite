# Expedite for developers

How to build Expedite and how it is put together. For what Expedite does, see the [README](README.md). For the design and the milestones, see [docs/PLAN.md](docs/PLAN.md).

## Stack

- **App shell:** Tauri 2, with a Rust backend in `src-tauri/` and a web UI shown in WebView2. No web server runs in release builds.
- **UI:** Svelte 5 and TypeScript, built with Vite. SvelteKit 3 in single-page mode (static adapter). SvelteKit's options are passed to its Vite plugin in `vite.config.js`; there is no `svelte.config.js`.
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

## Running

Run the app in development mode. This starts a Vite dev server for hot reload:

```powershell
npm run tauri dev
```

To work on the UI in a normal browser, run `npm run dev` and open http://localhost:1420. Outside Tauri there is no backend, so settings are kept in the browser's localStorage instead (`src/lib/api.ts`).

To try a build without touching your own settings and history, set `EXPEDITE_DATA_DIR` to an empty folder before starting Expedite:

```powershell
$env:EXPEDITE_DATA_DIR = "$env:TEMP\expedite-test"; npm run tauri dev
```

## Testing

```powershell
cd src-tauri; cargo test
```

Type-check the UI with `npm run check`.

## Icons

The app icon is drawn in `src-tauri/icons/icon-source.svg`; the mark inside the app is `src/lib/components/Mark.svelte`, which takes the theme's accent color. After changing the icon:

```powershell
npm run tauri icon src-tauri/icons/icon-source.svg
```

Then delete the `android` and `ios` folders that the command also creates in `src-tauri/icons`.

## Building

```powershell
npm run tauri build
```

The installer is written to `src-tauri/target/release/bundle/nsis/`. GitHub Actions builds it on every push to `main` (`.github/workflows/build.yml`) and keeps it as a downloadable artifact of the run.
