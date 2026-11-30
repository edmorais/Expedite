// Writes a test PDF with no dependencies: numbered pages of searchable text, an outline (one
// entry per chapter of ten pages), and optional unused padding to make a very large file, for
// checking that big PDFs open as fast as small ones.
//
// Usage: node scripts/make-test-pdf.mjs <out.pdf> [pages=60] [paddingMB=0]

import { openSync, writeSync, closeSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const [out, pagesArg = "60", padArg = "0"] = process.argv.slice(2);
if (!out) {
  console.error("Usage: node scripts/make-test-pdf.mjs <out.pdf> [pages=60] [paddingMB=0]");
  process.exit(1);
}
const pages = Math.max(1, Number(pagesArg));
const paddingBytes = Math.max(0, Number(padArg)) * 1024 * 1024;

const WORDS =
  "reading quickly is a pleasure when the reader opens every document at once and keeps its place expedite pages chapters tabs panes".split(" ");

function paragraph(seed, words) {
  const out = [];
  for (let i = 0; i < words; i++) out.push(WORDS[(seed * 7 + i * 13) % WORDS.length]);
  return out;
}

const escape = (s) => s.replace(/[\\()]/g, (c) => "\\" + c);

mkdirSync(dirname(out), { recursive: true });
const fd = openSync(out, "w");
let offset = 0;
const offsets = [];
const write = (data) => {
  const buf = typeof data === "string" ? Buffer.from(data, "latin1") : data;
  writeSync(fd, buf);
  offset += buf.length;
};
const obj = (n, body) => {
  offsets[n] = offset;
  write(`${n} 0 obj\n${body}\nendobj\n`);
};
const stream = (n, dict, data) => {
  offsets[n] = offset;
  write(`${n} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`);
  write(data);
  write("\nendstream\nendobj\n");
};

// Object numbers: 1 catalog, 2 pages, 3 outlines, 4 font, 5 bold font,
// then for each page a page object and a content stream, then outline items, then padding.
const pageObj = (i) => 6 + i * 2;
const contentObj = (i) => 7 + i * 2;
const chapters = Math.ceil(pages / 10);
const outlineObj = (c) => 6 + pages * 2 + c;
const paddingObj = 6 + pages * 2 + chapters;

write("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n");
obj(1, "<< /Type /Catalog /Pages 2 0 R /Outlines 3 0 R /PageMode /UseOutlines >>");
obj(2, `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${pageObj(i)} 0 R`).join(" ")}] >>`);
obj(3, `<< /Type /Outlines /First ${outlineObj(0)} 0 R /Last ${outlineObj(chapters - 1)} 0 R /Count ${chapters} >>`);
obj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
obj(5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");

for (let i = 0; i < pages; i++) {
  const chapter = Math.floor(i / 10) + 1;
  const lines = [`BT /F2 22 Tf 72 740 Td (${escape(`Chapter ${chapter}, page ${i + 1}`)}) Tj ET`];
  let y = 700;
  for (let p = 0; p < 4; p++) {
    const words = paragraph(i * 4 + p, 80);
    for (let l = 0; l < words.length; l += 12) {
      lines.push(`BT /F1 11 Tf 72 ${y} Td (${escape(words.slice(l, l + 12).join(" "))}) Tj ET`);
      y -= 15;
    }
    y -= 12;
  }
  lines.push(`BT /F1 9 Tf 290 40 Td (${i + 1}) Tj ET`);
  // A light rectangle and a line, so pages are not text only.
  lines.push(`0.9 0.93 0.95 rg 72 ${y - 90} 468 80 re f 0.2 0.4 0.6 RG 2 w 72 ${y - 100} m 540 ${y - 100} l S`);
  obj(
    pageObj(i),
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents ${contentObj(i)} 0 R >>`,
  );
  stream(contentObj(i), "", Buffer.from(lines.join("\n"), "latin1"));
}

for (let c = 0; c < chapters; c++) {
  const links = [
    c > 0 ? `/Prev ${outlineObj(c - 1)} 0 R` : "",
    c < chapters - 1 ? `/Next ${outlineObj(c + 1)} 0 R` : "",
  ].join(" ");
  obj(outlineObj(c), `<< /Title (Chapter ${c + 1}) /Parent 3 0 R ${links} /Dest [${pageObj(c * 10)} 0 R /XYZ null null null] >>`);
}

// Unused padding: nothing refers to it, so a reader that loads by range never reads it.
let objects = paddingObj;
if (paddingBytes > 0) {
  offsets[paddingObj] = offset;
  write(`${paddingObj} 0 obj\n<< /Length ${paddingBytes} >>\nstream\n`);
  const chunk = Buffer.alloc(8 * 1024 * 1024, 0x20);
  for (let left = paddingBytes; left > 0; left -= chunk.length) write(left >= chunk.length ? chunk : chunk.subarray(0, left));
  write("\nendstream\nendobj\n");
  objects = paddingObj + 1;
}

const xref = offset;
write(`xref\n0 ${objects}\n0000000000 65535 f \n`);
for (let n = 1; n < objects; n++) write(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
write(`trailer\n<< /Size ${objects} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
closeSync(fd);
console.log(`Wrote ${out}: ${pages} pages, ${(offset / 1024 / 1024).toFixed(1)} MB`);
