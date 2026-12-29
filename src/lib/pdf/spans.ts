// Highlights that run from one page to the next. An annotation belongs to one page of a PDF, so
// PDF.js ignores a selection that crosses pages. Here such a selection becomes one highlight on
// each page it touches, made (and undone) together, and gets the same buttons as any other.

/** A box on a page, in fractions of the page's size, as PDF.js takes them. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part of the selection that is on one page. */
interface Part {
  textLayer: HTMLElement;
  range: Range;
  boxes: Box[];
}

interface Editor {
  editComment(): void;
}

/** What is used here of PDF.js's AnnotationEditorUIManager. */
interface UIManager {
  highlightSelection(how?: string, comment?: boolean): void;
  getSelectionBoxes(textLayer: Element | null): Box[] | null;
  getLayer(pageIndex: number): { createAndAddNewEditor(at: object, centered: boolean, data: object): Editor | null } | undefined;
  getMode(): number;
  switchToMode(mode: number, then: () => void): void;
  showAllEditors(type: string, visible: boolean, update?: boolean): void;
  addCommands(command: Command): void;
}

interface Command {
  cmd: () => void;
  undo: () => void;
  mustExec?: boolean;
}

const layerOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(".textLayer") ?? null;

/** The selection, when it is not all on one page. */
function crossingRange(): Range | null {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (layerOf(range.commonAncestorContainer)) return null;
  return layerOf(range.startContainer) || layerOf(range.endContainer) ? range : null;
}

/** Turns a rectangle on screen into a box on its (possibly rotated) page. */
function toBox(r: DOMRect, page: DOMRect, rotation: string | null): Box {
  const x = (r.x - page.x) / page.width;
  const y = (r.y - page.y) / page.height;
  const w = r.width / page.width;
  const h = r.height / page.height;
  if (rotation === "90") return { x: y, y: 1 - x - w, width: h, height: w };
  if (rotation === "180") return { x: 1 - x - w, y: 1 - y - h, width: w, height: h };
  if (rotation === "270") return { x: 1 - y - h, y: x, width: h, height: w };
  return { x, y, width: w, height: h };
}

/** Some text of the selection, with its boxes on the page. */
interface Run {
  node: Text;
  from: number;
  to: number;
  boxes: Box[];
}

/** The selected text on one page, piece by piece. */
function runsOn(textLayer: HTMLElement, range: Range): Run[] {
  const page = textLayer.getBoundingClientRect();
  const rotation = textLayer.getAttribute("data-main-rotation");
  const runs: Run[] = [];
  // Text only: the layer also holds things as large as the page, which are not to be highlighted.
  const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!range.intersectsNode(node) || node.parentElement?.closest(".editToolbar, .endOfContent")) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    if (from >= to) continue;
    const text = document.createRange();
    text.setStart(node, from);
    text.setEnd(node, to);
    const boxes = [...text.getClientRects()].filter((r) => r.width && r.height).map((r) => toBox(r, page, rotation));
    if (boxes.length) runs.push({ node, from, to, boxes });
  }
  return runs;
}

/** A page number on its own, at the head or foot of the page. */
const isPageNumber = ({ node, boxes }: Run) =>
  /^[\s–—-]*\d{1,4}[\s–—-]*$/.test(node.data) && boxes.every((b) => b.y > 0.88 || b.y + b.height < 0.12);

/** The selection's part on each page, in page order. Page numbers at the breaks are left out. */
function partsOf(range: Range): Part[] {
  const pages = [...document.querySelectorAll<HTMLElement>(".pdfViewer .textLayer")]
    .filter((layer) => range.intersectsNode(layer))
    .map((textLayer) => ({ textLayer, runs: runsOn(textLayer, range) }))
    .filter(({ runs }) => runs.length);
  return pages.flatMap(({ textLayer, runs }, i) => {
    if (i < pages.length - 1 && isPageNumber(runs.at(-1)!)) runs.pop();
    if (i > 0 && runs.length && isPageNumber(runs[0])) runs.shift();
    if (!runs.length) return [];
    const last = runs.at(-1)!;
    const part = document.createRange();
    part.setStart(runs[0].node, runs[0].from);
    part.setEnd(last.node, last.to);
    return [{ textLayer, range: part, boxes: runs.flatMap((r) => r.boxes) }];
  });
}

/** Lets `m` highlight and comment on selections that cross pages. `highlightMode` is PDF.js's
 *  number for it; `onHighlight` is told the text of each highlight just before it is made. */
export function highlightAcrossPages(uiManager: unknown, highlightMode: number, onHighlight: (text: string) => void) {
  const m = uiManager as UIManager;
  const highlightSelection = m.highlightSelection.bind(m);
  const getSelectionBoxes = m.getSelectionBoxes.bind(m);

  // Asked for when placing the buttons by the selection, on the page where it was started. They
  // belong at its end, as on a single page.
  m.getSelectionBoxes = (textLayer) => {
    const range = crossingRange();
    const last = range && partsOf(range).at(-1);
    if (!last) return getSelectionBoxes(textLayer);
    if (last.textLayer !== textLayer) {
      queueMicrotask(() => {
        const buttons = textLayer?.querySelector(":scope > .editToolbar");
        if (buttons) last.textLayer.append(buttons);
      });
    }
    return last.boxes;
  };

  m.highlightSelection = (how = "", comment = false) => {
    const range = crossingRange();
    if (!range) return highlightSelection(how, comment);
    const selection = document.getSelection()!;
    // The text as copied, with its line breaks, which only a selection gives.
    const parts = partsOf(range).map((part) => {
      selection.removeAllRanges();
      selection.addRange(part.range);
      return { ...part, text: selection.toString() };
    });
    selection.empty();
    if (!parts.length) return;

    const reading = m.getMode() !== highlightMode;
    const create = () => {
      // Each highlight brings its own undo step: gather them into one.
      const steps: Command[] = [];
      const addCommands = m.addCommands;
      m.addCommands = (step) => void steps.push(step);
      let first: Editor | null = null;
      try {
        for (const { textLayer, range: r, boxes, text } of parts) {
          const page = Number(textLayer.closest<HTMLElement>(".page")?.dataset.pageNumber);
          onHighlight(text);
          const editor = m.getLayer(page - 1)?.createAndAddNewEditor({ x: 0, y: 0 }, false, {
            methodOfCreation: how,
            boxes,
            anchorNode: r.startContainer,
            anchorOffset: r.startOffset,
            focusNode: r.endContainer,
            focusOffset: r.endOffset,
            text,
          });
          first ??= editor ?? null;
        }
      } finally {
        m.addCommands = addCommands;
      }
      if (steps.length) {
        m.addCommands({
          cmd: () => steps.forEach((s) => s.cmd()),
          undo: () => [...steps].reverse().forEach((s) => s.undo()),
          mustExec: false,
        });
      }
      if (reading) m.showAllEditors("highlight", true, true);
      // One comment, where the highlighted text starts.
      if (comment) first?.editComment();
    };
    if (reading) m.switchToMode(highlightMode, create);
    else create();
  };
}
