// Draws the icons File Explorer shows for documents that open with Expedite: a cream page with
// the app icon's leaning book stripes, and a colored label with the format in a 3×5 pixel font.
//
// Each size is drawn on its own, so that the label and every pixel of its text fall on whole
// pixels: the type is never blurred or stretched. Its pixel grows with the icon (one per 32 px)
// and the text is centered in the label. At 16 and 20 px, there is no room for text and the label's
// color alone tells the formats apart.
//
// Writes src-tauri/icons/filetypes/<format>.ico, with every size as a PNG inside, and a 256 px
// PNG of each for previews. Needs the Tauri CLI (npm install) to turn the drawings into PNGs.
//
// Usage: node scripts/make-file-icons.mjs

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "src-tauri", "icons", "filetypes");

// Billy's palette, as in make-icons.mjs.
const ROSE = "#e0607e";
const GOLD = "#f0b44c";
const TEAL = "#5fc0b5";
const LAVENDER = "#b48ae8";

const TYPES = [
  { kind: "pdf", label: "PDF", color: ROSE, ink: "#ffffff" },
  { kind: "epub", label: "EPUB", color: TEAL, ink: "#ffffff" },
  { kind: "mobi", label: "MOBI", color: GOLD, ink: "#3a2a10" },
  { kind: "azw3", label: "AZW3", color: "#d4892f", ink: "#ffffff" },
  { kind: "fb2", label: "FB2", color: LAVENDER, ink: "#ffffff" },
  { kind: "fbz", label: "FBZ", color: "#8e63cf", ink: "#ffffff" },
  { kind: "cbz", label: "CBZ", color: "#1d2f78", ink: "#ffffff" },
];

// Windows asks for these sizes in File Explorer's views and at different display scales.
const SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

// A 3×5 pixel font, with just the letters the labels need.
const GLYPHS = {
  P: ["111", "101", "111", "100", "100"],
  D: ["110", "101", "101", "101", "110"],
  F: ["111", "100", "110", "100", "100"],
  E: ["111", "100", "110", "100", "111"],
  U: ["101", "101", "101", "101", "111"],
  B: ["110", "101", "110", "101", "110"],
  M: ["101", "111", "111", "101", "101"],
  O: ["111", "101", "101", "101", "111"],
  I: ["111", "010", "010", "010", "111"],
  A: ["010", "101", "111", "101", "101"],
  Z: ["111", "001", "010", "100", "111"],
  W: ["101", "101", "111", "111", "101"],
  C: ["111", "100", "100", "100", "111"],
  2: ["111", "001", "111", "100", "111"],
  3: ["111", "001", "011", "001", "111"],
};

/** The icon for one format at one size, as SVG in pixel units (viewBox 0 0 size size). */
function fileIcon(t, size) {
  const u = size / 64; // the drawing's units: a 64-unit grid
  const f = (n) => (n * u).toFixed(3);

  // The page, with its folded corner. Smooth edges are fine here.
  const page =
    `<path d="M${f(14)} ${f(3)}H${f(39)}L${f(51)} ${f(15)}V${f(61)}H${f(14)}Z" fill="#fbf7ee" stroke="#b9ab8f" stroke-width="${Math.max(1, 1.2 * u).toFixed(2)}" stroke-linejoin="round"/>` +
    `<path d="M${f(39)} ${f(3)}V${f(15)}H${f(51)}" fill="#ece2cc" stroke="#b9ab8f" stroke-width="${Math.max(1, 1.2 * u).toFixed(2)}" stroke-linejoin="round"/>`;

  // The app icon's books, leaning forward, inside the page. Left out where they would be mush.
  let books = "";
  if (size >= 24) {
    [
      [ROSE, 22, 29],
      [GOLD, 19, 32],
      [TEAL, 23, 27],
      [LAVENDER, 18, 33],
    ].forEach(([color, x, w], i) => {
      const y = 14 + i * 6.4;
      const h = 4.4;
      const k = 1.6;
      books += `<polygon points="${f(x + k)},${f(y)} ${f(x + w + k)},${f(y)} ${f(x + w)},${f(y + h)} ${f(x)},${f(y + h)}" fill="${color}"/>`;
    });
  }

  // The label: whole pixels, square corners, sticking out left of the page.
  const lx = Math.round(4 * u);
  let lw = Math.round(51 * u) - lx;
  const bottom = Math.round(54 * u);
  if (size < 24) {
    const lh = Math.round(15 * u);
    return svg(size, page, `<rect x="${lx}" y="${bottom - lh}" width="${lw}" height="${lh}" fill="${t.color}"/>`);
  }

  // One text pixel per 32 px of icon, the same for every format (sized for four letters).
  let px = Math.max(1, Math.floor(size / 32));
  while (px > 1 && 15 * px + 2 * px > lw) px--;
  const chars = [...t.label];
  const tw = (chars.length * 4 - 1) * px;
  // Room above and below the text, then even, so the text sits exactly in the middle.
  let lh = Math.max(Math.round(15 * u), 7 * px);
  if ((lh - 5 * px) % 2) lh++;
  if ((lw - tw) % 2) lw++;
  const ly = bottom - lh;
  const x0 = lx + (lw - tw) / 2;
  const y0 = ly + (lh - 5 * px) / 2;
  let text = "";
  chars.forEach((ch, i) => {
    (GLYPHS[ch] ?? []).forEach((row, r) =>
      [...row].forEach((bit, c) => {
        if (bit === "1") text += `<rect x="${x0 + (i * 4 + c) * px}" y="${y0 + r * px}" width="${px}" height="${px}"/>`;
      }),
    );
  });
  return svg(size, page + books, `<rect x="${lx}" y="${ly}" width="${lw}" height="${lh}" fill="${t.color}"/><g fill="${t.ink}">${text}</g>`);
}

function svg(size, smooth, crisp) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${smooth}<g shape-rendering="crispEdges">${crisp}</g></svg>`;
}

/** An .ico file holding PNG images (as Windows has read since Vista). */
function ico(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

const cli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
const work = mkdtempSync(join(tmpdir(), "expedite-file-icons-"));
mkdirSync(out, { recursive: true });
try {
  for (const t of TYPES) {
    const pngs = [];
    for (const size of SIZES) {
      const src = join(work, `${t.kind}-${size}.svg`);
      const dir = join(work, `${t.kind}-${size}`);
      writeFileSync(src, fileIcon(t, size));
      execFileSync(process.execPath, [cli, "icon", src, "-o", dir, "-p", String(size)], { stdio: "ignore" });
      const data = readFileSync(join(dir, `${size}x${size}.png`));
      pngs.push({ size, data });
      if (size === 256) writeFileSync(join(out, `${t.kind}-256.png`), data);
    }
    writeFileSync(join(out, `${t.kind}.ico`), ico(pngs));
    console.log(`wrote ${t.kind}.ico (${SIZES.join(", ")} px)`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
