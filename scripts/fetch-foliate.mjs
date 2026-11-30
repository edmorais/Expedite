// Fetches foliate-js (the e-book engine) at a pinned commit into vendor/foliate-js, and checks
// the files against a pinned SHA-256 before using them. Runs before `npm run dev` and
// `npm run build`; does nothing when the pinned version is already there.
//
// foliate-js has no releases and is not on npm, so updating it is a deliberate step: change
// COMMIT, run this script with --update to print the new hash, read the changes, then set HASH.
//
// Usage: node scripts/fetch-foliate.mjs [--update]

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const COMMIT = "78914aef4466eb960965702401634c2cb348e9b1";
const HASH = "b78c8e91f1707fb51647c02c60b451afed4353fe3b2e518113220702f23986f6";

/** The files Expedite uses. Not pdf.js: Expedite reads PDFs with its own PDF.js. */
const FILES = [
  "LICENSE",
  "view.js",
  "epub.js",
  "epubcfi.js",
  "comic-book.js",
  "fb2.js",
  "mobi.js",
  "fixed-layout.js",
  "paginator.js",
  "progress.js",
  "overlayer.js",
  "search.js",
  "text-walker.js",
  "tts.js",
  "footnotes.js",
  "vendor/zip.js",
  "vendor/fflate.js",
];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dest = join(root, "vendor", "foliate-js");
const stamp = join(dest, "COMMIT");
const update = process.argv.includes("--update");

if (!update && existsSync(stamp) && readFileSync(stamp, "utf8") === COMMIT) process.exit(0);

const NUL = String.fromCharCode(0);

/** Text in a tar header field, up to its first NUL. */
function field(header, start, end) {
  const text = header.subarray(start, end).toString("utf8");
  const cut = text.indexOf(NUL);
  return cut < 0 ? text : text.slice(0, cut);
}

/** The files in a tar archive, by path. Handles ustar prefixes and pax path records. */
function untar(buf) {
  const files = new Map();
  let paxPath = null;
  for (let off = 0; off + 512 <= buf.length; ) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const size = parseInt(field(header, 124, 136).trim() || "0", 8);
    const type = String.fromCharCode(header[156] || 48);
    const prefix = field(header, 345, 500);
    const name = paxPath ?? (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100));
    const body = buf.subarray(off + 512, off + 512 + size);
    paxPath = null;
    if (type === "x") {
      for (const record of body.toString("utf8").split("\n")) {
        const at = record.indexOf(" path=");
        if (at >= 0) paxPath = record.slice(at + " path=".length);
      }
    } else if (type === "0") {
      files.set(name, Buffer.from(body));
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/** One hash over all kept files, by path and content, so it does not depend on the archive. */
function hashFiles(dir) {
  const h = createHash("sha256");
  for (const f of FILES) {
    h.update(f + NUL);
    h.update(readFileSync(join(dir, f)));
    h.update(NUL);
  }
  return h.digest("hex");
}

const work = mkdtempSync(join(tmpdir(), "foliate-"));
try {
  const url = `https://codeload.github.com/johnfactotum/foliate-js/tar.gz/${COMMIT}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}`);
  const entries = untar(gunzipSync(Buffer.from(await res.arrayBuffer())));
  const src = join(work, "src");
  for (const f of FILES) {
    const data = entries.get(`foliate-js-${COMMIT}/${f}`);
    if (!data) throw new Error(`foliate-js archive has no ${f}`);
    mkdirSync(dirname(join(src, f)), { recursive: true });
    writeFileSync(join(src, f), data);
  }

  const actual = hashFiles(src);
  if (update) {
    console.log(`foliate-js ${COMMIT}\nHASH = "${actual}"`);
  } else if (actual !== HASH) {
    throw new Error(`foliate-js files do not match the pinned hash.\n  expected ${HASH}\n  got      ${actual}`);
  } else {
    rmSync(dest, { recursive: true, force: true });
    for (const f of FILES) {
      mkdirSync(dirname(join(dest, f)), { recursive: true });
      cpSync(join(src, f), join(dest, f));
    }
    cpSync(join(src, "LICENSE"), join(root, "src-tauri", "licenses", "foliate-js-LICENSE.txt"));
    writeFileSync(stamp, COMMIT);
    console.log(`Fetched foliate-js ${COMMIT.slice(0, 12)} to vendor/foliate-js`);
  }
} catch (err) {
  console.error(String(err?.message ?? err));
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
