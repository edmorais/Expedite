// Draws Expedite's icons: a stack of books leaning forward, each with a speed line, in Billy's
// colors and style (https://github.com/edmorais/Billy).
//
//   src-tauri/icons/icon-source.svg  the app icon: the books on a rounded deep-blue tile that
//                                    fills the icon, with a slight gradient and a soft emboss
//   src-tauri/icons/*.png, .ico, .icns  the same, as the files Windows and the installer use
//   static/expedite-mark.svg         the mark used inside the app: just the books
//   static/favicon.png               the 32 px icon
//
// Up to 48 px, the icon is drawn again for each size, with every book on whole pixels and only the
// details that fit, so that it stays sharp. Needs the Tauri CLI (npm install) to make the PNGs.
//
// Usage: node scripts/make-icons.mjs

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ico } from "./ico.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Billy's palette.
const ROSE = "#e0607e";
const GOLD = "#f0b44c";
const TEAL = "#5fc0b5";
const LAVENDER = "#b48ae8";
const CREAM = "#f6efe2";
const PAGES = "#fbf6ea";
const PAGE_LINE = "#dccfb3";

// The books, top to bottom: color, where the bottom-left corner is, length, the speed line's
// length, and whether the book shows its pages (the others show their spines).
const BOOKS = [
  { color: ROSE, x: 396, w: 400, trail: 100, pages: false },
  { color: GOLD, x: 346, w: 470, trail: 140, pages: true },
  { color: TEAL, x: 416, w: 390, trail: 90, pages: false },
  { color: LAVENDER, x: 326, w: 500, trail: 150, pages: true },
  { color: CREAM, x: 376, w: 450, trail: 110, pages: false },
];
const H = 110; // height of a book
const GAP = 10; // the books rest on each other, with just a line between them
const TOP = 512 - (BOOKS.length * H + (BOOKS.length - 1) * GAP) / 2;
const LEAN = 36; // how far a book's top edge sits right of its bottom edge
const TRAIL_GAP = 50; // between a speed line and its book
const TRAIL_WIDTH = 28;
const ROUND = 12; // the books' corners

/** A darker shade of a color, for the bands on spines. */
function darker(hex, amount = 0.22) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * (1 - amount)));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** The books and their speed lines. `outline` adds a faint edge, so the cream book shows on
 *  light backgrounds. */
function books({ outline = false } = {}) {
  const skew = (-Math.atan(LEAN / H) * 180) / Math.PI;
  const edge = outline ? ` stroke="#000000" stroke-opacity="0.18" stroke-width="8"` : "";
  let defs = "";
  let s = "";
  BOOKS.forEach((b, r) => {
    const y = TOP + r * (H + GAP);
    const mid = y + H / 2;
    // The speed line, level with the book's middle, where its leaning edge is. It fades out
    // behind the book.
    const end = b.x + LEAN / 2 - TRAIL_GAP + TRAIL_WIDTH / 2;
    const start = end - b.trail - TRAIL_WIDTH;
    defs += `<linearGradient id="t${r}" gradientUnits="userSpaceOnUse" x1="${start}" y1="0" x2="${end}" y2="0"><stop offset="0" stop-color="${b.color}" stop-opacity="0.35"/><stop offset="0.75" stop-color="${b.color}"/></linearGradient>`;
    s += `<rect x="${start}" y="${mid - TRAIL_WIDTH / 2}" width="${end - start}" height="${TRAIL_WIDTH}" rx="${TRAIL_WIDTH / 2}" fill="url(#t${r})"${edge}/>`;
    // The book, drawn upright and leaned forward about its bottom edge.
    const bottom = y + H;
    s += `<g transform="translate(0 ${bottom}) skewX(${skew.toFixed(3)}) translate(0 ${-bottom})">`;
    const band = darker(b.color);
    if (b.pages) {
      // Seen from the pages' side: the spine on the left, a cover above and below, and the pages
      // between them, set in a little on the right.
      const cover = 17;
      const right = b.x + b.w;
      s += `<path d="M${right} ${y}H${b.x + ROUND}Q${b.x} ${y} ${b.x} ${y + ROUND}V${bottom - ROUND}Q${b.x} ${bottom} ${b.x + ROUND} ${bottom}H${right}V${bottom - cover}H${b.x + 28}V${y + cover}H${right}Z" fill="${b.color}"${edge}/>`;
      s += `<rect x="${b.x + 28}" y="${y + cover}" width="${b.w - 46}" height="${H - 2 * cover}" fill="${PAGES}"/>`;
      for (const f of [0.38, 0.62]) {
        s += `<rect x="${b.x + 28}" y="${y + H * f - 3}" width="${b.w - 46}" height="6" fill="${PAGE_LINE}"/>`;
      }
      s += `<rect x="${right - 24}" y="${y + cover}" width="6" height="${H - 2 * cover}" fill="${PAGE_LINE}"/>`;
    } else {
      const bw = 17;
      s += `<rect x="${b.x}" y="${y}" width="${b.w}" height="${H}" rx="${ROUND}" fill="${b.color}"${edge}/>`;
      s += `<rect x="${b.x + 30}" y="${y}" width="${bw}" height="${H}" fill="${band}"/>`;
      s += `<rect x="${b.x + b.w - 30 - bw}" y="${y}" width="${bw}" height="${H}" fill="${band}"/>`;
      s += `<rect x="${b.x + b.w * 0.36}" y="${mid - 7}" width="${b.w * 0.28}" height="14" rx="7" fill="${band}"/>`;
    }
    s += `</g>`;
  });
  return `<defs>${defs}</defs>${s}`;
}

const DEEP = `<linearGradient id="deep" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#25398c"/>
      <stop offset="1" stop-color="#0b1a46"/>
    </linearGradient>`;

// The tile fills the whole canvas, with no margin and no shadow; only its rounded corners are
// transparent. As Billy's, with a deep blue in place of its violet and wine.
function appIcon({ radius = 160 } = {}) {
  const tile = `x="64" y="64" width="896" height="896" rx="${radius}"`;
  const rim = `x="69" y="69" width="886" height="886" rx="${radius - 5}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="64 64 896 896">
  <!-- Generated by scripts/make-icons.mjs. -->
  <defs>
    ${DEEP}
    <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.34"/>
      <stop offset="0.4" stop-color="#ffffff" stop-opacity="0.06"/>
      <stop offset="0.6" stop-color="#000000" stop-opacity="0.06"/>
      <stop offset="1" stop-color="#000000" stop-opacity="0.4"/>
    </linearGradient>
  </defs>
  <rect ${tile} fill="url(#deep)"/>
  ${books()}
  <rect ${rim} fill="none" stroke="url(#rim)" stroke-width="10"/>
</svg>
`;
}

// The small sizes, in pixels: a book's height, the space between books, where the first starts,
// and a speed line's height and distance from the top of its book.
const SMALL = {
  16: { h: 2, gap: 0, top: 3, line: 1, at: 0 },
  20: { h: 2, gap: 1, top: 3, line: 1, at: 0 },
  24: { h: 3, gap: 1, top: 3, line: 1, at: 1 },
  32: { h: 4, gap: 1, top: 4, line: 2, at: 1 },
  40: { h: 5, gap: 1, top: 6, line: 1, at: 2 },
  48: { h: 6, gap: 1, top: 7, line: 2, at: 2 },
};

/** The app icon at one of the small sizes: books on whole pixels, without the finest details. */
function smallIcon(size) {
  const { h, gap, top, line, at } = SMALL[size];
  const px = (v) => ((v - 64) / 896) * size;
  const lean = (h * LEAN) / H;
  const shape = (x1, x2, y, y2, by, fill) => {
    const k = (v) => ((by - v) / h) * lean;
    return `<polygon points="${[[x1 + k(y), y], [x2 + k(y), y], [x2 + k(y2), y2], [x1 + k(y2), y2]].map((p) => p.map((n) => +n.toFixed(3)).join(",")).join(" ")}" fill="${fill}"/>`;
  };
  let s = "";
  BOOKS.forEach((b, r) => {
    const y = top + r * (h + gap);
    const by = y + h;
    const x = Math.round(px(b.x));
    const right = Math.round(px(b.x + b.w));
    s += shape(x, right, y, by, by, b.color);
    if (b.pages && h >= 3) s += shape(x + Math.max(1, size / 32), right - (h >= 5 ? 0.5 : 0), y + 1, by - 1, by, PAGES);
    else if (!b.pages && h >= 4) {
      const w = Math.max(1, Math.round(size / 40));
      s += shape(x + w, x + 2 * w, y, by, by, darker(b.color)) + shape(right - 2 * w, right - w, y, by, by, darker(b.color));
    }
    const end = Math.round(px(b.x + LEAN / 2 - TRAIL_GAP + TRAIL_WIDTH / 2));
    const start = Math.round(px(b.x + LEAN / 2 - TRAIL_GAP - TRAIL_WIDTH / 2 - b.trail));
    s += `<rect x="${start}" y="${y + at}" width="${end - start}" height="${line}" fill="${b.color}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><defs>${DEEP}</defs><rect width="${size}" height="${size}" rx="${((160 / 896) * size).toFixed(2)}" fill="url(#deep)"/>${s}</svg>`;
}

// Inside the app: only the books, on a transparent background, cropped to them.
const pad = 16;
const left = Math.min(...BOOKS.map((b) => b.x + LEAN / 2 - TRAIL_GAP - b.trail)) - TRAIL_WIDTH / 2 - pad;
const right = Math.max(...BOOKS.map((b) => b.x + b.w + LEAN)) + pad;
const top = TOP - pad;
const bottom = TOP + BOOKS.length * H + (BOOKS.length - 1) * GAP + pad;
const mark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${right - left} ${bottom - top}">
  <!-- Generated by scripts/make-icons.mjs. -->
  ${books({ outline: true })}
</svg>
`;

const icons = join(root, "src-tauri", "icons");
const source = join(icons, "icon-source.svg");
writeFileSync(source, appIcon());
writeFileSync(join(root, "static", "expedite-mark.svg"), mark);

const cli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
const work = mkdtempSync(join(tmpdir(), "expedite-icons-"));
const tauriIcon = (...args) => execFileSync(process.execPath, [cli, "icon", ...args], { stdio: "ignore" });
try {
  // Every file from the full drawing, replacing only those already here (not the phone icons).
  const full = join(work, "full");
  tauriIcon(source, "-o", full);
  for (const name of readdirSync(full)) if (existsSync(join(icons, name)) && /\.(png|icns)$/.test(name)) copyFileSync(join(full, name), join(icons, name));

  // The .ico: the small sizes from their own drawings, the rest from the full one.
  const pngs = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256].map((size) => {
    let src = source;
    if (SMALL[size]) writeFileSync((src = join(work, `${size}.svg`)), smallIcon(size));
    const dir = join(work, String(size));
    tauriIcon(src, "-o", dir, "-p", String(size));
    return { size, data: readFileSync(join(dir, `${size}x${size}.png`)) };
  });
  writeFileSync(join(icons, "icon.ico"), ico(pngs));
  const small = pngs.find((p) => p.size === 32).data;
  writeFileSync(join(icons, "32x32.png"), small);
  writeFileSync(join(root, "static", "favicon.png"), small);
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log("wrote src-tauri/icons, static/expedite-mark.svg and static/favicon.png");
