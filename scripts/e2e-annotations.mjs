// Drives a test copy of the release app through the Chrome DevTools Protocol (WebView2's
// remote debugging, on a local port), to check annotating and saving end to end:
//   1. highlight text in a PDF, comment on it from its pop-up, save with Ctrl+S, and check the
//      file on disk;
//   2. highlight text in an EPUB and check the note is kept in the database.
//
// Needs a release build (npm run tauri build) and the test files (make-test-pdf.mjs and
// make-test-books.mjs). It runs its own copy of Expedite with its own data folder, so it does not
// touch your files or settings. Python reads the database at the end.
//
// Usage: node scripts/e2e-annotations.mjs
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = join(tmpdir(), "expedite-e2e");
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const pdf = join(work, "annotate-me.pdf");
const epub = join(work, "book.epub");
copyFileSync(join(repo, "test-files", "sample.pdf"), pdf);
copyFileSync(join(repo, "test-files", "book.epub"), epub);
const before = readFileSync(pdf).length;

const PORT = 9333;
const app = spawn(join(repo, "src-tauri", "target", "release", "expedite.exe"), [pdf, epub], {
  env: { ...process.env, EXPEDITE_DATA_DIR: join(work, "data"), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
  stdio: "ignore",
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
let nextId = 0;
const waiting = new Map();
function send(method, params = {}) {
  const id = ++nextId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function mouse(type, x, y, buttons = 1) {
  await send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
}
async function click(x, y) {
  await mouse("mouseMoved", x, y, 0);
  await mouse("mousePressed", x, y);
  await mouse("mouseReleased", x, y, 0);
}
async function drag(x1, y1, x2, y2) {
  await mouse("mouseMoved", x1, y1, 0);
  await mouse("mousePressed", x1, y1);
  for (let i = 1; i <= 10; i++) await mouse("mouseMoved", x1 + ((x2 - x1) * i) / 10, y1 + ((y2 - y1) * i) / 10);
  await mouse("mouseReleased", x2, y2, 0);
}
async function key(keyName, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: keyName, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: keyName, code, windowsVirtualKeyCode: vk, modifiers });
}
const rectOf = (selector) =>
  evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.offsetParent && getComputedStyle(e.closest('.view') ?? document.body).visibility !== 'hidden'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);

const results = [];
try {
  let target;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(500);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      target = list.find((t) => t.type === "page");
    } catch {}
  }
  if (!target) throw new Error("No debuggable page");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) {
      waiting.get(msg.id)[msg.error ? "reject" : "resolve"](msg.error ? new Error(msg.error.message) : msg.result);
      waiting.delete(msg.id);
    }
  };
  await new Promise((r) => (ws.onopen = r));
  await sleep(2500);

  // 1. The PDF: show its tab, pick the highlight tool, drag across the first line of text.
  const tabs = await evaluate(`[...document.querySelectorAll('[data-tab] .name')].map(n => n.textContent)`);
  results.push(`tabs: ${tabs.join(", ")}`);
  const pdfTab = await rectOf(`[data-tab][title$="annotate-me.pdf"]`);
  await click(pdfTab.x + 20, pdfTab.y + 10);
  await sleep(1500);
  const tool = await rectOf(`button[aria-label="Highlight"]`);
  await click(tool.x + tool.w / 2, tool.y + tool.h / 2);
  await sleep(400);
  const line = await rectOf(`.textLayer span`);
  results.push(`text span found: ${!!line}`);
  await drag(line.x + 2, line.y + line.h / 2, line.x + Math.min(line.w, 300), line.y + line.h / 2);
  await sleep(800);
  results.push(`tab shows unsaved dot: ${await evaluate(`!!document.querySelector('[data-tab].on .dot')`)}`);
  // A comment, from the highlight's pop-up: select it, Comment, type, Ctrl+Enter.
  const mark = await rectOf(`.highlightEditor`);
  await click(mark.x + mark.w / 2, mark.y + mark.h / 2);
  await sleep(500);
  results.push(`pop-up buttons: ${await evaluate(`[...document.querySelectorAll('.editToolbar:not(.hidden) button')].map(b => b.title).join(', ')`)}`);
  const commentBtn = await rectOf(`.editToolbar button.comment`);
  await click(commentBtn.x + commentBtn.w / 2, commentBtn.y + commentBtn.h / 2);
  await sleep(500);
  results.push(`comment box focused: ${await evaluate(`document.activeElement?.closest('.comment-box') != null`)}`);
  await send("Input.insertText", { text: "A comment from the test" });
  await key("Enter", "Enter", 13, 2);
  await sleep(500);
  results.push(`comment marker shown: ${await evaluate(`!!document.querySelector('.annotationCommentButton')`)}`);
  // The marker opens the comment; Edit puts the box on top of it; a click away closes it.
  const popupShown = `(() => { const p = document.querySelector('.commentPopup'); return !!p && getComputedStyle(p).display !== 'none'; })()`;
  const marker = await rectOf(`.annotationCommentButton`);
  await click(marker.x + marker.w / 2, marker.y + marker.h / 2);
  await sleep(500);
  results.push(`comment pop-up opens from the marker: ${await evaluate(popupShown)}`);
  const editBtn = await rectOf(`.commentPopupEdit`);
  await click(editBtn.x + editBtn.w / 2, editBtn.y + editBtn.h / 2);
  await sleep(500);
  results.push(`edit box on top, pop-up closed: ${await evaluate(`(() => { const b = document.querySelector('.comment-box'); const r = b.getBoundingClientRect(); return !b.hidden && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + 20)); })()`)}, ${!(await evaluate(popupShown))}`);
  await key("Escape", "Escape", 27);
  await sleep(300);
  await click(marker.x + marker.w / 2, marker.y + marker.h / 2);
  await sleep(500);
  await click(tool.x - 200, tool.y + 300);
  await sleep(400);
  results.push(`comment pop-up closes on a click away: ${!(await evaluate(popupShown))}`);
  // Ctrl+S, with the focus in the page.
  await click(tool.x - 200, tool.y + 300);
  await key("s", "KeyS", 83, 2);
  await sleep(2500);
  results.push(`notice: ${await evaluate(`document.querySelector('.notice')?.textContent?.trim() ?? '(none)'`)}`);
  results.push(`unsaved dot after saving: ${await evaluate(`!!document.querySelector('[data-tab].on .dot')`)}`);
  const saved = readFileSync(pdf);
  results.push(`PDF on disk: ${before} -> ${saved.length} bytes; has a Highlight annotation: ${saved.includes("/Highlight")}; has the comment: ${saved.includes("A comment from the test")}`);
  // A second highlight, saved from the app menu this time.
  const tool2 = await rectOf(`button[aria-label="Highlight"]`);
  await click(tool2.x + tool2.w / 2, tool2.y + tool2.h / 2);
  await sleep(300);
  const lines = await evaluate(`[...document.querySelectorAll('.textLayer span')].filter(e => e.offsetParent).slice(2, 3).map(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })`);
  const line2 = lines[0];
  await drag(line2.x + 2, line2.y + line2.h / 2, line2.x + Math.min(line2.w, 300), line2.y + line2.h / 2);
  await sleep(800);
  const brand = await rectOf(`.app-menu .brand`);
  await click(brand.x + 20, brand.y + 10);
  for (let i = 0; i < 20 && !(await evaluate(`!!document.querySelector('.app-menu [role=menuitem]')`)); i++) await sleep(100);
  const saveItem = await evaluate(`(() => { const b = [...document.querySelectorAll('.app-menu [role=menuitem]')].find(b => b.textContent.trim().startsWith('Save') && !b.textContent.includes('copy')); const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, disabled: b.getAttribute('aria-disabled') === 'true' }; })()`);
  results.push(`menu Save enabled after a second highlight: ${!saveItem.disabled}`);
  await click(saveItem.x + 20, saveItem.y + saveItem.h / 2);
  await sleep(2500);
  const savedTwice = readFileSync(pdf).toString("latin1");
  results.push(`after saving from the menu: ${(savedTwice.match(/\/Subtype\s*\/Highlight/g) ?? []).length} highlights in the file`);

  // With the Select tool, selecting text shows the floating Comment and Highlight buttons.
  const select = await rectOf(`[aria-label="Select"]`);
  await click(select.x + select.w / 2, select.y + select.h / 2);
  await sleep(400);
  const line3 = (await evaluate(`[...document.querySelectorAll('.textLayer span')].filter(e => e.offsetParent).slice(5, 6).map(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })`))[0];
  await drag(line3.x + 2, line3.y + line3.h / 2, line3.x + Math.min(line3.w, 300), line3.y + line3.h / 2);
  await sleep(600);
  results.push(`floating buttons on selected text: ${await evaluate(`[...document.querySelectorAll('.textLayer .editToolbar button')].map(b => b.title).join(', ') || '(none)'`)}`);
  await click(tool.x - 200, tool.y + 300);
  await sleep(300);
  // The Notes panel lists them, read back from the saved file.
  const notesBtn = await rectOf(`button[aria-label="Notes"]`);
  await click(notesBtn.x + 10, notesBtn.y + 10);
  await sleep(1500);
  results.push(`Notes list: ${await evaluate(`[...document.querySelectorAll('.view:not(.hidden) .notes-panel .head')].map(h => h.textContent.replace(/\\s+/g, ' ').trim()).join(' | ') || '(empty)'`)}`);
  results.push(`Notes comments: ${await evaluate(`[...document.querySelectorAll('.view:not(.hidden) .notes-panel .comment')].map(t => t.textContent.trim()).join(' | ') || '(none)'`)}`);
  // The Notes pane follows unsaved changes: remove a saved highlight, then add one.
  const notesNow = `[...document.querySelectorAll('.view:not(.hidden) .notes-panel li')].map(li => li.innerText.replace(/\\s+/g, ' ').trim()).join(' | ') || '(empty)'`;
  const hlTool = await rectOf(`button[aria-label="Highlight"]`);
  await click(hlTool.x + hlTool.w / 2, hlTool.y + hlTool.h / 2);
  await sleep(500);
  const savedMark = await rectOf(`.highlightEditor`);
  await click(savedMark.x + savedMark.w / 2, savedMark.y + savedMark.h / 2);
  await sleep(400);
  const trash = await rectOf(`.editToolbar:not(.hidden) .deleteButton`);
  await click(trash.x + trash.w / 2, trash.y + trash.h / 2);
  await sleep(600);
  results.push(`Notes after removing a saved highlight: ${await evaluate(notesNow)}`);
  const line4 = (await evaluate(`[...document.querySelectorAll('.textLayer span')].filter(e => e.offsetParent).slice(8, 9).map(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })`))[0];
  await drag(line4.x + 2, line4.y + line4.h / 2, line4.x + Math.min(line4.w, 200), line4.y + line4.h / 2);
  for (let i = 0; i < 30 && (await evaluate(`document.querySelectorAll('.view:not(.hidden) .notes-panel li').length`)) < 2; i++) await sleep(100);
  results.push(`highlights on the page: ${await evaluate(`document.querySelectorAll('.highlightEditor:not(.hidden)').length`)}`);
  results.push(`Notes after a new highlight: ${await evaluate(notesNow)}`);
  results.push(`unsaved note shown: ${await evaluate(`!!document.querySelector('.view:not(.hidden) .notes-panel .unsaved')`)}`);

  // Side panels: drag their edges wider; the outline marks and follows the page being read.
  const widthOf = (sel) => evaluate(`[...document.querySelectorAll('.view:not(.hidden) ${sel}')].find(e => e.offsetParent)?.offsetWidth ?? 0`);
  const notesEdge = await rectOf(`.notes-panel .resizer`);
  const notesBefore = await widthOf(".notes-panel");
  await drag(notesEdge.x + 3, notesEdge.y + 200, notesEdge.x + 3 - 80, notesEdge.y + 200);
  await sleep(300);
  results.push(`Notes panel dragged wider: ${notesBefore} -> ${await widthOf(".notes-panel")}`);
  const sideBtn = await rectOf(`button[aria-label="Sidebar"]`);
  await click(sideBtn.x + sideBtn.w / 2, sideBtn.y + sideBtn.h / 2);
  await sleep(500);
  const outlineTab = await evaluate(`(() => { const b = [...document.querySelectorAll('.view:not(.hidden) .sidebar [role=tab]')].find(b => b.textContent === 'Outline' && b.offsetParent); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await click(outlineTab.x, outlineTab.y);
  await sleep(800);
  const currentEntry = `[...document.querySelectorAll('.view:not(.hidden) .sidebar .row.current')].map(r => r.textContent.trim()).join(',') || '(none)'`;
  results.push(`outline entry on page 1: ${await evaluate(currentEntry)}`);
  await evaluate(`(() => { const i = [...document.querySelectorAll('.view:not(.hidden) input[aria-label="Page number"]')].find(e => e.offsetParent); i.value = '25'; i.dispatchEvent(new Event('input', { bubbles: true })); i.form ? i.form.requestSubmit() : i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await sleep(1000);
  results.push(`outline entry on page 25: ${await evaluate(currentEntry)}`);
  const sideEdge = await rectOf(`.sidebar .resizer`);
  const sideBefore = await widthOf(".sidebar");
  await drag(sideEdge.x + 3, sideEdge.y + 300, sideEdge.x + 3 + 80, sideEdge.y + 300);
  await sleep(300);
  results.push(`sidebar dragged wider: ${sideBefore} -> ${await widthOf(".sidebar")}; corners: ${await evaluate(`getComputedStyle([...document.querySelectorAll('.view:not(.hidden) .sidebar')].find(e => e.offsetParent)).borderRadius`)}`);

  // A highlight across a page break: one part on each page, undone together, and saved.
  const parts = `document.querySelectorAll('.view:not(.hidden) .page[data-page-number="25"] .highlightEditor, .view:not(.hidden) .page[data-page-number="26"] .highlightEditor').length`;
  const across = await evaluate(`(async () => {
    const page = (n) => [...document.querySelectorAll('.view:not(.hidden) .page[data-page-number="' + n + '"]')].find(e => e.offsetParent);
    const c = page(26).closest('.container');
    c.scrollTop += page(26).getBoundingClientRect().top - c.getBoundingClientRect().top - c.clientHeight / 2;
    const lines = (n) => [...page(n).querySelectorAll('.textLayer span')].filter(e => e.textContent.trim().length > 20);
    for (let i = 0; i < 40 && !(lines(25).length && lines(26).length); i++) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 500));
    const mid = (e, f) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width * f, y: r.y + r.height / 2 }; };
    return { from: mid(lines(25).at(-1), 0.3), to: mid(lines(26)[1], 0.5) };
  })()`);
  const waitFor = async (expression) => {
    for (let i = 0; i < 30 && !(await evaluate(expression)); i++) await sleep(100);
    return evaluate(parts);
  };
  await drag(across.from.x, across.from.y, across.to.x, across.to.y);
  const made = await waitFor(`${parts} === 2`);
  await key("z", "KeyZ", 90, 2);
  const undone = await waitFor(`${parts} === 0`);
  await key("y", "KeyY", 89, 2);
  results.push(`highlight across pages 25-26, undone, redone: ${made}, ${undone}, ${await waitFor(`${parts} === 2`)} parts`);
  await key("s", "KeyS", 83, 2);
  await sleep(2500);
  results.push(`after saving it: ${(readFileSync(pdf).toString("latin1").match(/\/Subtype\s*\/Highlight/g) ?? []).length} highlights written`);
  results.push(`Notes on pages 25-26: ${await evaluate(`[...document.querySelectorAll('.view:not(.hidden) .notes-panel li')].map(li => li.innerText.replace(/\\s+/g, ' ').trim()).filter(t => /Page 2[56]/.test(t)).join(' | ') || '(none)'`)}`);

  // 2. The EPUB: show its tab, select a line inside the book's iframe, choose blue.
  const epubTab = await rectOf(`[data-tab][title$="book.epub"]`);
  await click(epubTab.x + 20, epubTab.y + 10);
  await sleep(2500);
  const book = await rectOf(`.view:not(.hidden) .book`);
  let blue = null;
  for (const dy of [0.2, 0.3, 0.4, 0.5]) {
    const y = book.y + book.h * dy;
    await drag(book.x + book.w * 0.26, y, book.x + book.w * 0.36, y);
    await sleep(700);
    blue = await rectOf(`.selbar button[aria-label="Highlight blue"]`);
    if (blue) break;
  }
  results.push(`selection bar shown: ${!!blue}`);
  if (blue) await click(blue.x + blue.w / 2, blue.y + blue.h / 2);
  await sleep(1200);
} catch (err) {
  results.push(`ERROR: ${err.message}`);
} finally {
  app.kill();
  await sleep(1000);
}

const db = join(work, "data", "expedite.db");
try {
  const notes = execFileSync("python", ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); print(c.execute('select color, quote from book_annotations').fetchall())", db]).toString().trim();
  results.push(`book notes in the database: ${notes}`);
} catch (err) {
  results.push(`could not read the database: ${err.message}`);
}
console.log(results.join("\n"));
rmSync(work, { recursive: true, force: true });
