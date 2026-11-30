import { defineConfig } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
// Tauri has no Node.js server for server-side rendering, so adapter-static builds a single-page
// app with an index.html fallback. See https://v2.tauri.app/start/frontend/sveltekit/
import adapter from "@sveltejs/adapter-static";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
/** foliate-js can show PDFs through its own copy of PDF.js, which Expedite does not ship (it
 *  reads PDFs with its own PDF.js). This answers foliate's `import('./pdf.js')` with a stub. */
/** @type {import("vite").Plugin} */
const foliateWithoutPdf = {
  name: "foliate-without-pdf",
  enforce: "pre",
  resolveId(id, importer) {
    if (id === "./pdf.js" && importer?.replaceAll("\\", "/").includes("/vendor/foliate-js/")) return "virtual:foliate-pdf-stub";
  },
  load(id) {
    if (id === "virtual:foliate-pdf-stub") return "export const makePDF = () => { throw new Error('Expedite reads PDFs with its own PDF.js.') }";
  },
};

export default defineConfig(async () => ({
  plugins: [
    foliateWithoutPdf,
    await sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter({ fallback: "index.html" }),
      alias: { $lib: "src/lib", $foliate: "vendor/foliate-js" },
    }),
  ],

  // Options for `tauri dev` and `tauri build`:
  // 1. Keep Rust errors on screen.
  clearScreen: false,
  // 2. Tauri expects a fixed port, so fail if that port is taken.
  server: {
    port: 1420,
    strictPort: true,
    host: host || "127.0.0.1",
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    // 3. Don't watch the Rust sources.
    watch: { ignored: ["**/src-tauri/**"] },
    // Test documents (see scripts/make-test-pdf.mjs), for ?open= in the development browser.
    fs: { allow: ["test-files"] },
  },
}));
