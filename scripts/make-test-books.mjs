// Writes test e-books with no dependencies: an EPUB 3 (chapters, a table of contents, footnotes
// and an image), an FB2, an FBZ (a zipped FB2) and a CBZ comic (SVG pages).
//
// Usage: node scripts/make-test-books.mjs [folder=test-files]

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? "test-files";
mkdirSync(dir, { recursive: true });

// A minimal zip writer: stored (uncompressed) entries, which every reader accepts.

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

// Text

const WORDS = "the reader turned another page and the story carried on quietly through the long afternoon light while somewhere a clock kept time expedite".split(" ");
const sentence = (seed, n = 18) => {
  const w = Array.from({ length: n }, (_, i) => WORDS[(seed * 7 + i * 11) % WORDS.length]);
  return w[0][0].toUpperCase() + w.join(" ").slice(1) + ".";
};
const paragraph = (seed) => Array.from({ length: 5 }, (_, i) => sentence(seed * 5 + i)).join(" ");

const CHAPTERS = 6;

// EPUB 3

const chapter = (n) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>Chapter ${n}</title></head>
<body>
<section epub:type="chapter">
<h1 id="c${n}">Chapter ${n}</h1>
${Array.from({ length: 14 }, (_, p) =>
  p === 2
    ? `<p>${paragraph(n * 20 + p)} A note sits here.<a epub:type="noteref" href="#fn${n}" id="r${n}">${n}</a></p>`
    : p === 6 && n === 1
      ? `<p><img src="figure.svg" alt="A blue square" style="width: 50%"/></p>`
      : `<p>${paragraph(n * 20 + p)}</p>`,
).join("\n")}
<aside epub:type="footnote" id="fn${n}"><p>Footnote ${n}: the clock in chapter ${n} was always five minutes fast.</p></aside>
</section>
</body>
</html>`;

const nav = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>Contents</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>
${Array.from({ length: CHAPTERS }, (_, i) => `<li><a href="ch${i + 1}.xhtml">Chapter ${i + 1}</a></li>`).join("\n")}
</ol></nav>
</body>
</html>`;

const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="en">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">urn:uuid:7d1a3f2e-1111-4a2b-9c3d-expedite0001</dc:identifier>
<dc:title>The Afternoon Clock</dc:title>
<dc:creator>Test Author</dc:creator>
<dc:language>en</dc:language>
<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="figure" href="figure.svg" media-type="image/svg+xml"/>
${Array.from({ length: CHAPTERS }, (_, i) => `<item id="ch${i + 1}" href="ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join("\n")}
</manifest>
<spine>
${Array.from({ length: CHAPTERS }, (_, i) => `<itemref idref="ch${i + 1}"/>`).join("\n")}
</spine>
</package>`;

const figure = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="400" height="300" fill="#2f6fb3"/><text x="200" y="160" font-size="32" text-anchor="middle" fill="#fff" font-family="sans-serif">Figure 1</text></svg>`;

writeFileSync(
  join(dir, "book.epub"),
  zip([
    ["mimetype", "application/epub+zip"],
    [
      "META-INF/container.xml",
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    ],
    ["OEBPS/content.opf", opf],
    ["OEBPS/nav.xhtml", nav],
    ["OEBPS/figure.svg", figure],
    ...Array.from({ length: CHAPTERS }, (_, i) => [`OEBPS/ch${i + 1}.xhtml`, chapter(i + 1)]),
  ]),
);

// FB2 and FBZ

const fb2 = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>prose</genre><author><first-name>Test</first-name><last-name>Writer</last-name></author>
<book-title>A Fiction Book</book-title><lang>en</lang></title-info></description>
<body>
${Array.from({ length: 4 }, (_, s) => `<section><title><p>Part ${s + 1}</p></title>
${Array.from({ length: 10 }, (_, p) => `<p>${paragraph(s * 40 + p)}</p>`).join("\n")}
</section>`).join("\n")}
</body>
</FictionBook>`;

writeFileSync(join(dir, "book.fb2"), fb2);
writeFileSync(join(dir, "book.fbz"), zip([["book.fb2", fb2]]));

// CBZ: eight SVG pages

const colors = ["#c8102e", "#f0b44c", "#3d7a55", "#2f6fb3", "#6b3fa0", "#0f7c82", "#c2410c", "#4338ca"];
const page = (n) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200" viewBox="0 0 800 1200"><rect width="800" height="1200" fill="#fdfbf5"/><rect x="40" y="40" width="720" height="520" rx="12" fill="${colors[n % 8]}"/><rect x="40" y="600" width="350" height="560" rx="12" fill="${colors[(n + 3) % 8]}"/><rect x="410" y="600" width="350" height="560" rx="12" fill="${colors[(n + 5) % 8]}"/><text x="400" y="320" font-size="96" text-anchor="middle" fill="#fff" font-family="sans-serif">Page ${n + 1}</text></svg>`;

writeFileSync(join(dir, "comic.cbz"), zip(Array.from({ length: 8 }, (_, i) => [`pages/page-${String(i + 1).padStart(2, "0")}.svg`, page(i)])));

console.log(`Wrote book.epub, book.fb2, book.fbz and comic.cbz to ${dir}`);
