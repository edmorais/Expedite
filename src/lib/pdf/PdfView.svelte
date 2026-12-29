<script lang="ts">
  // One PDF, read with PDF.js's PDFViewer component and Expedite's own toolbar, sidebar and
  // find bar. PDF.js draws only the pages in view; the file loads by range (see pdfjs.ts).
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import type { DocFile } from "#lib/documents.ts";
  import Icon, { type IconName } from "#lib/components/Icon.svelte";
  import PanelResizer from "#lib/components/PanelResizer.svelte";
  import { clampPanelWidth } from "#lib/panels.svelte.ts";
  import { loadPdfjs, openPdf, type PDFDocumentProxy, type Pdfjs } from "./pdfjs";
  import Outline, { type OutlineNode } from "./Outline.svelte";
  import Thumbnails from "./Thumbnails.svelte";
  import type { Position } from "#lib/layout.svelte.ts";
  import { COVER_WIDTH, canvasToJpeg } from "#lib/covers.ts";
  import type { LoadedInfo } from "#lib/workspace/loaded.ts";
  import { togglePresentation, type Driver, type Saver, type ViewPanels } from "#lib/layout.svelte.ts";
  import { ask } from "#lib/dialogs.ts";
  import { inTauri } from "#lib/api.ts";
  import { invoke } from "@tauri-apps/api/core";
  import AnnotationList, { type PdfAnnotation } from "./AnnotationList.svelte";
  import { printPdf } from "./print.ts";
  import { LASER_CURSOR } from "#lib/laser.ts";
  import { highlightAcrossPages } from "./spans.ts";
  import { CommentManager, type CommentRequest } from "./comments.ts";
  import { HIGHLIGHT_COLORS, INK_COLORS, setToolColor, toolColors, type ToolColors } from "./tools.svelte.ts";
  import { copyText, openContextMenu } from "#lib/contextmenu.svelte.ts";
  import { showInFolder } from "#lib/documents.ts";
  import { pdfPageColors, pdfPageMode } from "#lib/pages.svelte.ts";
  import { theme } from "#lib/theme.svelte.ts";
  import { notify } from "#lib/notices.svelte.ts";

  let {
    file,
    visible = true,
    active = true,
    initial,
    onPosition,
    onError,
    onFirstPage,
    onModified,
    onLoaded,
    onSaver,
    onNotice,
    onDriver,
    presenting = false,
    panels,
    onPanels,
  }: {
    /** Which side panels to open with, as the tab last had them. */
    panels?: ViewPanels;
    /** Called when side panels open or close, so they come back next time. */
    onPanels?: (panels: ViewPanels) => void;
    /** Shown full screen, alone: page by page, the whole page, on black. */
    presenting?: boolean;
    /** Offers a way for other panes to move this view (synced scrolling). Returns the withdrawal. */
    onDriver?: (driver: Driver) => () => void;
    file: DocFile;
    /** Offers this view's Save, so closing the tab can save first. Returns the withdrawal. */
    onSaver?: (saver: Saver) => () => void;
    /** A short message for the user, such as "Saved". */
    onNotice?: (message: string) => void;
    /** Called once the document is open, with its title and author and a way to make a cover. */
    onLoaded?: (info: LoadedInfo) => void;
    /** Shown on screen. Hidden views stop drawing and, after a while, drop their pages. */
    visible?: boolean;
    /** The view keyboard shortcuts go to: the shown tab of the focused pane. */
    active?: boolean;
    /** Where to open the document. */
    initial?: Position;
    /** Called as the reader moves around, with where it now stands. */
    onPosition?: (position: Position) => void;
    onError: (message: string) => void;
    /** Called once, when the first page has been drawn, with the time it took to open. */
    onFirstPage?: (ms: number) => void;
    /** Called when the annotations change, with whether there are unsaved changes. */
    onModified?: (modified: boolean) => void;
  } = $props();

  type Viewer = InstanceType<Pdfjs["viewer"]["PDFViewer"]>;
  type EventBus = InstanceType<Pdfjs["viewer"]["EventBus"]>;
  type LinkService = InstanceType<Pdfjs["viewer"]["PDFLinkService"]>;

  let container: HTMLDivElement;
  let pageInput: HTMLInputElement | undefined = $state();
  let findInput: HTMLInputElement | undefined = $state();

  let pdfjs: Pdfjs | null = $state.raw(null);
  let viewer: Viewer | null = null;
  let bus: EventBus | null = null;
  let links: LinkService | null = null;
  let task: Awaited<ReturnType<typeof openPdf>> | null = null;
  let doc: PDFDocumentProxy | null = $state.raw(null);
  let destroyed = false;

  let loading = $state(true);
  let failed = $state("");
  let pageCount = $state(0);
  let page = $state(1);
  let pageText = $state("1");
  let scale = $state(1);
  let scalePreset = $state("auto");
  let rotation = $state(0);
  let scrollMode = $state(0);
  let spreadMode = $state(0);
  let editorMode = $state(0);

  const startPanels = untrack(() => panels);
  let sidebarOpen = $state(startPanels?.sidebar ?? false);
  let sidebarTab: "pages" | "outline" = $state(startPanels?.section === "outline" ? "outline" : "pages");
  let notesOpen = $state(startPanels?.notes ?? false);
  // This view's own panel widths, so views side by side are sized apart.
  let sidebarWidth = $state(clampPanelWidth("sidebar", startPanels?.sidebarWidth));
  let notesWidth = $state(clampPanelWidth("notes", startPanels?.notesWidth));
  $effect(() => {
    const now = { sidebar: sidebarOpen, section: sidebarTab, notes: notesOpen, sidebarWidth, notesWidth };
    untrack(() => onPanels?.(now));
  });
  let outline: OutlineNode[] = $state([]);
  /** The page of each outline entry that has one, with its place in the tree, in outline order. */
  let outlinePages: { path: number[]; page: number }[] = $state([]);
  /** The outline entry for the page being read: the last one starting on it or before it. */
  const outlineHere = $derived.by(() => {
    let best: { path: number[]; page: number } | null = null;
    for (const e of outlinePages) if (e.page <= page && (!best || e.page >= best.page)) best = e;
    return best?.path;
  });

  let findOpen = $state(false);
  let query = $state("");
  let caseSensitive = $state(false);
  let entireWord = $state(false);
  let findStatus = $state("");
  let matches = $state({ current: 0, total: 0 });

  let passwordPrompt: { retry: boolean; submit: (pw: string) => void } | null = $state(null);
  let password = $state("");

  let menu: "layout" | null = $state(null);

  let modified = $state(false);
  let saving = $state(false);
  /** Where the reader stands; a reopened document goes back there. */
  let here: Position | undefined = untrack(() => initial);
  /** The annotations saved in the file; `annotations` adds the changes not saved yet. */
  let savedAnnotations: PdfAnnotation[] | null = $state(null);
  /** Bumped when the annotations may have changed, to list them again. */
  let annotationsChanged = $state(0);
  const annotations = $derived.by(() => {
    void annotationsChanged;
    return withUnsaved(savedAnnotations);
  });
  let annotationsLoading = $state(false);

  const zoomPresets = [
    { value: "auto", label: "Automatic" },
    { value: "page-fit", label: "Page fit" },
    { value: "page-width", label: "Page width" },
    { value: "page-actual", label: "Actual size" },
  ];
  const zoomSteps = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

  onMount(async () => {
    const started = performance.now();
    try {
      pdfjs = await loadPdfjs();
      const { EventBus, PDFLinkService, PDFFindController, PDFViewer } = pdfjs.viewer;
      bus = new EventBus();
      links = new PDFLinkService({ eventBus: bus });
      const findController = new PDFFindController({ eventBus: bus, linkService: links });
      comments = new CommentManager(pdfjs.lib, (request) => openCommentBox(request));
      comments.dialogElement = commentBoxEl ?? null;
      viewer = new PDFViewer({
        container,
        eventBus: bus,
        linkService: links,
        findController,
        // Turns on PDF.js's annotation editor; tools are chosen with `annotationEditorMode`.
        annotationEditorMode: pdfjs.lib.AnnotationEditorType.NONE,
        annotationEditorHighlightColors: "yellow=#FFFF98,green=#53FFBC,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F",
        imageResourcesPath: "/pdfjs/images/",
        // Comments on annotations (see comments.ts). PDF.js takes this option; its types omit it.
        ...({ commentManager: comments } as object),
        removePageBorders: false,
        // Buttons over selected text, to highlight it or comment on it (as in Billy). PDF.js reads
        // this option, though its types leave it out.
        ...({ enableHighlightFloatingButton: true } as object),
        // In dark mode, pages may be drawn in the theme's colors (see pages.svelte.ts).
        pageColors: pdfPageColors() ?? undefined,
      });
      links.setViewer(viewer);
      listen(started);

      const opened = await openDocument();
      if (!opened) return;
      withdrawSaver = onSaver?.({ save: () => save(), saveCopy: () => saveCopy(), print: () => print() });
      withdrawDriver = onDriver?.({
        goToPage: (n) => goTo(n),
        goToFraction: (f) => goTo(Math.round(f * Math.max(0, pageCount - 1)) + 1),
      });
      opened.getMetadata().then(({ info }) => {
        const meta = info as { Title?: string; Author?: string };
        onLoaded?.({ title: meta.Title, author: meta.Author, cover: () => drawCover(opened) });
      }).catch(() => onLoaded?.({ cover: () => drawCover(opened) }));
    } catch (err) {
      if (destroyed) return;
      loading = false;
      failed = describe(err);
      onError(`${file.name}: ${failed}`);
    }
  });

  let withdrawSaver: (() => void) | undefined;
  interface EditorManager {
    highlightSelection(how?: string): void;
    updateParams(type: number, value: unknown): void;
    readonly hasSelection: boolean;
    unselectAll(): void;
  }
  let editorManager: EditorManager | null = null;

  // The box to write a comment on an annotation in, opened from its pop-up (see comments.ts).
  let comments: CommentManager | null = null;
  let commentBox: (CommentRequest & { value: string; left: number; top: number }) | null = $state(null);
  let commentBoxEl: HTMLDivElement | undefined = $state();
  let commentInput: HTMLTextAreaElement | undefined = $state();

  async function openCommentBox(request: CommentRequest | null) {
    if (!request) {
      commentBox = null;
      relist();
      return;
    }
    // By the annotation, kept inside the window.
    const width = 320;
    const height = Math.max(170, (request.height ?? 0) + 110);
    const left = Math.max(8, Math.min(request.x, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(request.y, window.innerHeight - height - 8));
    commentBox = { ...request, value: request.text, left, top };
    await tick();
    commentInput?.focus();
  }

  function commentKeys(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      comments?.cancel();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (commentBox && commentBox.value !== commentBox.text) comments?.save(commentBox.value);
    }
  }

  /** Sets the color the tool uses next. A selected highlight or drawing takes it too. */
  function applyColor(tool: keyof ToolColors, color: string) {
    const m = editorManager;
    if (!m || !pdfjs) return;
    const type = pdfjs.lib.AnnotationEditorParamsType[tool === "highlight" ? "HIGHLIGHT_COLOR" : "INK_COLOR"];
    // PDF.js gives a color to the selected annotations or, with none selected, to the next ones.
    if (m.hasSelection) {
      m.updateParams(type, color);
      m.unselectAll();
    }
    m.updateParams(type, color);
  }

  function pickColor(tool: keyof ToolColors, color: string) {
    setToolColor(tool, color);
    applyColor(tool, color);
  }

  // The right-click menu on the pages.
  function pageMenu(event: MouseEvent) {
    if (!viewer || !doc) return;
    event.preventDefault();
    const selection = document.getSelection();
    const selected = selection && !selection.isCollapsed && container.contains(selection.anchorNode) ? selection.toString().trim() : "";
    const short = selected.length > 32 ? selected.slice(0, 30).trimEnd() + "…" : selected;
    openContextMenu(event.clientX, event.clientY, [
      ...(selected
        ? [
            { label: "Copy", shortcut: "Ctrl+C", onSelect: () => copyText(selected) },
            { label: "Highlight", disabled: !editorManager, onSelect: () => editorManager?.highlightSelection("context_menu") },
            {
              label: `Find “${short}”`,
              onSelect: async () => {
                query = selected;
                await openFind();
                find(false);
              },
            },
            "separator" as const,
          ]
        : []),
      { label: "Zoom in", shortcut: "Ctrl+=", onSelect: () => zoomBy(1) },
      { label: "Zoom out", shortcut: "Ctrl+-", onSelect: () => zoomBy(-1) },
      {
        label: "Zoom",
        submenu: zoomPresets.map((z) => ({ label: z.label + (scalePreset === z.value ? "  ✓" : ""), onSelect: () => setZoom(z.value) })),
      },
      "separator",
      { label: "Rotate", onSelect: rotate },
      { label: presenting ? "Stop presenting" : "Present", shortcut: "Ctrl+L", onSelect: () => togglePresentation() },
      { label: "Print…", shortcut: "Ctrl+P", onSelect: () => print() },
      "separator",
      ...(file.path ? [{ label: "Show in folder", onSelect: () => showInFolder(file.path).catch((err) => onError(String(err))) }] : []),
    ]);
  }
  let withdrawDriver: (() => void) | undefined;

  /** Opens (or reopens) the file in the viewer. */
  async function openDocument(): Promise<PDFDocumentProxy | null> {
    const previous = task;
    task = await openPdf(file);
    task.onPassword = (submit: (pw: string) => void, reason: number) => {
      password = "";
      passwordPrompt = { retry: reason === pdfjs!.lib.PasswordResponses.INCORRECT_PASSWORD, submit };
    };
    const opened = await task.promise;
    if (destroyed) return null;
    doc = opened;
    passwordPrompt = null;
    pageCount = opened.numPages;
    viewer!.setDocument(opened);
    links!.setDocument(opened);
    previous?.destroy();
    const storage = opened.annotationStorage as unknown as { onSetModified: () => void; onResetModified: () => void };
    storage.onSetModified = () => {
      modified = true;
      onModified?.(true);
    };
    watchStorage(opened);
    storage.onResetModified = () => {
      modified = false;
      onModified?.(false);
    };
    modified = false;
    onModified?.(false);
    savedAnnotations = null;
    highlightTexts.clear();
    outlinePages = [];
    opened.getOutline().then((items) => {
      outline = (items ?? []) as OutlineNode[];
      mapOutline(opened, outline);
    });
    return opened;
  }

  // Saving

  /** Saves the annotations into the file. True when saved. */
  async function save(): Promise<boolean> {
    if (!doc || saving) return false;
    if (!inTauri || file.fileId === undefined) {
      onError("Saving needs the Expedite app.");
      return false;
    }
    saving = true;
    try {
      const bytes = await doc.saveDocument();
      const send = (force: boolean) =>
        invoke<{ saved: boolean; changedOnDisk: boolean; size: number; modified: number }>("save_pdf", bytes, {
          headers: { "x-file": String(file.fileId), "x-expected-modified": String(file.modified), "x-force": force ? "1" : "0" },
        });
      let outcome = await send(false);
      if (outcome.changedOnDisk) {
        const replace = await ask(
          `${file.name} changed on disk since Expedite opened it. Replace it with your annotated version?`,
          "Replace",
        );
        if (!replace) return false;
        outcome = await send(true);
      }
      if (!outcome.saved) return false;
      file.size = outcome.size;
      file.modified = outcome.modified;
      // Reopen the saved file where the reader is, so later changes build on it.
      await openDocument();
      onNotice?.(`Saved ${file.name}`);
      return true;
    } catch (err) {
      onError(String(err));
      return false;
    } finally {
      saving = false;
    }
  }

  /** Saves the annotated PDF as a new file. */
  async function saveCopy() {
    if (!doc || saving) return;
    if (!inTauri || file.fileId === undefined) {
      onError("Saving needs the Expedite app.");
      return;
    }
    saving = true;
    try {
      const bytes = await doc.saveDocument();
      const path = await invoke<string | null>("save_pdf_copy", bytes, { headers: { "x-file": String(file.fileId) } });
      if (path) onNotice?.(`Saved a copy: ${path.split(/[\\/]/).pop()}`);
    } catch (err) {
      onError(String(err));
    } finally {
      saving = false;
    }
  }

  // Printing: pages are drawn at print resolution first, which takes a moment for long PDFs.

  let printing: { done: number; total: number; cancelled: boolean } | null = $state(null);

  async function print() {
    if (!doc || !pdfjs || printing) return;
    printing = { done: 0, total: doc.numPages, cancelled: false };
    try {
      await printPdf(
        doc,
        pdfjs.lib.AnnotationMode.ENABLE_STORAGE,
        ({ done }) => {
          if (printing) printing.done = done;
        },
        () => !!printing?.cancelled,
      );
    } catch (err) {
      onError(`Could not print ${file.name}: ${err}`);
    } finally {
      printing = null;
    }
  }

  // The annotations in the file, for the sidebar. Read when the list is first shown.

  const LISTED = new Set([
    "Highlight", "Underline", "StrikeOut", "Squiggly", "Text", "FreeText", "Ink", "Stamp",
    "Square", "Circle", "Line", "Polygon", "PolyLine", "Caret", "FileAttachment",
  ]);

  async function loadAnnotations() {
    const pdf = doc;
    if (!pdf || annotationsLoading) return;
    annotationsLoading = true;
    const found: PdfAnnotation[] = [];
    try {
      for (let n = 1; n <= pdf.numPages; n++) {
        const pageProxy = await pdf.getPage(n);
        const list = (await pageProxy.getAnnotations({ intent: "display" })) as {
          id: string;
          subtype: string;
          rect: number[];
          contentsObj?: { str?: string };
          textContent?: string[];
          overlaidText?: string;
          titleObj?: { str?: string };
        }[];
        for (const a of list) {
          if (!LISTED.has(a.subtype)) continue;
          const quoted = (a.textContent?.join(" ") || a.overlaidText || "").trim();
          const contents = (a.contentsObj?.str ?? "").trim();
          // A highlight's own text is what it marks; its contents, when different, are a comment.
          const comment = quoted && contents !== quoted ? contents : "";
          const text = quoted || contents;
          found.push({ id: a.id, page: n, subtype: a.subtype, rect: a.rect, text, comment, author: a.titleObj?.str ?? "" });
        }
        if (doc !== pdf) return;
      }
      savedAnnotations = found;
    } finally {
      annotationsLoading = false;
    }
  }

  $effect(() => {
    if (notesOpen && savedAnnotations === null && doc) loadAnnotations();
  });

  // Some changes (a color, an undo, a comment deleted) reach PDF.js's storage without a call to
  // watch; any click or key may have made one, so the list is checked again after each.
  $effect(() => {
    if (!notesOpen) return;
    // Changes made while the pane was closed.
    untrack(() => annotationsChanged++);
    document.addEventListener("pointerup", relist, true);
    document.addEventListener("keyup", relist, true);
    return () => {
      document.removeEventListener("pointerup", relist, true);
      document.removeEventListener("keyup", relist, true);
      clearTimeout(relistTimer);
    };
  });

  // Changes not saved yet: PDF.js keeps each added, changed or deleted annotation in the
  // document's annotation storage, and gives them in the form it will save them in.

  /** The text of each highlight made here, by editor id. PDF.js does not give it back. */
  const highlightTexts = new Map<string, string>();
  /** The selected text, while PDF.js makes a highlight of it. */
  let highlighting: { text: string; until: number } | null = null;

  interface Unsaved {
    id?: string;
    deleted?: boolean;
    annotationType?: number;
    pageIndex: number;
    rect?: number[];
    value?: string;
    popup?: { contents?: string; deleted?: boolean };
  }

  /** The saved annotations with the unsaved changes applied, in page order. */
  function withUnsaved(saved: PdfAnnotation[] | null): PdfAnnotation[] | null {
    if (!saved || !doc || !pdfjs || !modified) return saved;
    const map = (doc.annotationStorage as unknown as { serializable: { map?: Map<string, Unsaved> } }).serializable.map;
    if (!map?.size) return saved;
    const types = pdfjs.lib.AnnotationEditorType;
    const subtypes: Record<number, string> = { [types.HIGHLIGHT]: "Highlight", [types.FREETEXT]: "FreeText", [types.INK]: "Ink", [types.STAMP]: "Stamp" };
    const commentOf = (popup: Unsaved["popup"]) => (popup && !popup.deleted ? (popup.contents ?? "").trim() : "");
    const removed = new Set<string>();
    const changed = new Map<string, Unsaved>();
    const added: PdfAnnotation[] = [];
    for (const [key, u] of map) {
      if (u.id) {
        // An annotation already in the file.
        if (u.deleted) removed.add(u.id);
        else changed.set(u.id, u);
        continue;
      }
      const subtype = u.annotationType !== undefined ? subtypes[u.annotationType] : undefined;
      if (u.deleted || !subtype || !u.rect) continue;
      const text = subtype === "Highlight" ? (highlightTexts.get(key) ?? "") : (u.value ?? "").trim();
      added.push({ id: key, page: u.pageIndex + 1, subtype, rect: [...u.rect], text, comment: commentOf(u.popup), author: "" });
    }
    const kept = saved
      .filter((a) => !removed.has(a.id))
      .map((a) => {
        const u = changed.get(a.id);
        if (!u) return a;
        return {
          ...a,
          text: a.subtype === "FreeText" && u.value !== undefined ? u.value.trim() : a.text,
          comment: u.popup ? commentOf(u.popup) : a.comment,
        };
      });
    // By page, then from the top of the page down.
    return [...kept, ...added].sort((a, b) => a.page - b.page || b.rect[3] - a.rect[3]);
  }

  // List them again a moment after anything that may change them.
  let relistTimer: ReturnType<typeof setTimeout> | undefined;
  function relist() {
    clearTimeout(relistTimer);
    // Cheap while the pane is closed: the list is only worked out when shown.
    relistTimer = setTimeout(() => annotationsChanged++, 150);
  }

  /** Notes the text of each new highlight, and lists the annotations again when they change. */
  function watchEditing(uiManager: EditorManager) {
    const m = uiManager as EditorManager & { highlightSelection: (...args: unknown[]) => void };
    const note = (selected: string) => {
      const text = selected.replace(/\s+/g, " ").trim();
      highlighting = text ? { text, until: Date.now() + 2000 } : null;
    };
    highlightAcrossPages(uiManager, pdfjs!.lib.AnnotationEditorType.HIGHLIGHT, note);
    const highlightSelection = m.highlightSelection.bind(m);
    m.highlightSelection = (...args: unknown[]) => {
      note(document.getSelection()?.toString() ?? "");
      highlightSelection(...args);
      relist();
    };
  }

  function watchStorage(pdf: PDFDocumentProxy) {
    const storage = pdf.annotationStorage as unknown as {
      setValue: (key: string, value: unknown) => void;
      remove: (key: string) => void;
    };
    const setValue = storage.setValue.bind(storage);
    const remove = storage.remove.bind(storage);
    storage.setValue = (key, value) => {
      const editor = value as { annotationElementId?: string | null; constructor: { _type?: string } };
      if (highlighting && editor?.constructor?._type === "highlight" && !editor.annotationElementId && !highlightTexts.has(key)) {
        if (Date.now() < highlighting.until) highlightTexts.set(key, highlighting.text);
        highlighting = null;
      }
      setValue(key, value);
      relist();
    };
    storage.remove = (key) => {
      remove(key);
      relist();
    };
  }

  function goToAnnotation(a: PdfAnnotation) {
    viewer?.scrollPageIntoView({ pageNumber: a.page, destArray: [null, { name: "XYZ" }, a.rect[0] - 20, a.rect[3] + 20, null] });
  }

  /** The first page, small, as a JPEG. */
  async function drawCover(pdf: PDFDocumentProxy): Promise<Blob | null> {
    const first = await pdf.getPage(1);
    const base = first.getViewport({ scale: 1 });
    const viewport = first.getViewport({ scale: COVER_WIDTH / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await first.render({ canvas, viewport }).promise;
    return canvasToJpeg(canvas);
  }

  function describe(err: unknown): string {
    const name = (err as { name?: string })?.name;
    if (name === "InvalidPDFException") return "This file is damaged or is not a PDF.";
    if (name === "PasswordException") return "This PDF needs a password.";
    return String((err as Error)?.message ?? err);
  }

  const fitted = (value: string) => zoomPresets.some((z) => z.value === value);

  /** The zoom to open at, from a saved position. Before 1.1, zooms other than the fitted ones
   *  were saved in percent; ones at or past PDF.js's largest (1000%) came from reading those as
   *  factors, so they open fitted instead. */
  function savedZoom(p: Position): string {
    if (p.zoom && p.zoom >= 0.1 && p.zoom <= 10) return String(p.zoom);
    if (typeof p.scale === "string" && fitted(p.scale)) return p.scale;
    const legacy = Number(p.scale) / 100;
    return legacy >= 0.1 && legacy < 10 ? String(legacy) : "auto";
  }

  function listen(started: number) {
    if (!bus || !viewer) return;
    let first = true;
    bus.on("pagesinit", () => {
      const v = viewer!;
      const initial = here;
      if (initial) {
        if (initial.scrollMode !== undefined) v.scrollMode = initial.scrollMode;
        if (initial.spreadMode !== undefined) v.spreadMode = initial.spreadMode;
        if (initial.rotation) v.pagesRotation = initial.rotation;
        v.currentScaleValue = savedZoom(initial);
        const pageNumber = Math.min(Math.max(1, initial.page || 1), v.pagesCount);
        if (initial.top !== undefined || initial.left !== undefined) {
          v.scrollPageIntoView({ pageNumber, destArray: [null, { name: "XYZ" }, initial.left ?? null, initial.top ?? null, null] });
        } else {
          v.currentPageNumber = pageNumber;
        }
      } else {
        v.currentScaleValue = "auto";
      }
      loading = false;
    });
    bus.on(
      "updateviewarea",
      ({ location }: { location?: { pageNumber: number; scale: string | number; top: number; left: number; rotation: number } }) => {
        if (!location || loading) return;
        here = {
          page: location.pageNumber,
          fraction: pageCount > 1 ? (location.pageNumber - 1) / (pageCount - 1) : 1,
          // A fitted zoom is kept by name, so it fits again; any other as a factor. (PDF.js's
          // `location.scale` is in percent, which is not what `currentScaleValue` takes.)
          ...(fitted(scalePreset) ? { scale: scalePreset } : { zoom: Math.round(viewer!.currentScale * 10000) / 10000 }),
          top: Math.round(location.top),
          left: Math.round(location.left),
          rotation: location.rotation,
          scrollMode: viewer!.scrollMode,
          spreadMode: viewer!.spreadMode,
        };
        onPosition?.(here);
      },
    );
    bus.on("pagerendered", () => {
      if (!first) return;
      first = false;
      onFirstPage?.(performance.now() - started);
    });
    bus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => {
      page = pageNumber;
      if (document.activeElement !== pageInput) pageText = String(pageNumber);
    });
    bus.on("scalechanging", ({ scale: s, presetValue }: { scale: number; presetValue?: string }) => {
      scale = s;
      scalePreset = presetValue ?? "";
    });
    bus.on("rotationchanging", ({ pagesRotation }: { pagesRotation: number }) => (rotation = pagesRotation));
    bus.on("scrollmodechanged", ({ mode }: { mode: number }) => (scrollMode = mode));
    bus.on("spreadmodechanged", ({ mode }: { mode: number }) => (spreadMode = mode));
    bus.on("annotationeditormodechanged", ({ mode }: { mode: number }) => (editorMode = mode));
    bus.on("annotationeditoruimanager", ({ uiManager }: { uiManager: EditorManager }) => {
      editorManager = uiManager;
      watchEditing(uiManager);
    });
    bus.on("annotationeditorstateschanged", relist);
    // The tools take their colors once PDF.js has set them up, with the first page's editor layer.
    let colored = false;
    bus.on("annotationeditorlayerrendered", () => {
      if (colored || !editorManager) return;
      colored = true;
      if (editorManager.hasSelection) return;
      editorManager.updateParams(pdfjs!.lib.AnnotationEditorParamsType.HIGHLIGHT_COLOR, toolColors.highlight);
      editorManager.updateParams(pdfjs!.lib.AnnotationEditorParamsType.INK_COLOR, toolColors.ink);
    });
    // PDF.js asks the app to switch tools when it makes an annotation itself (Highlight from the
    // menu); the highlight is added once the mode has changed.
    bus.on("showannotationeditorui", ({ mode }: { mode: number }) => {
      if (viewer) viewer.annotationEditorMode = { mode };
    });
    bus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: { current: number; total: number } }) => {
      matches = matchesCount;
    });
    bus.on(
      "updatefindcontrolstate",
      ({ state, previous, matchesCount }: { state: number; previous?: boolean; matchesCount: { current: number; total: number } }) => {
        const S = pdfjs!.viewer.FindState;
        matches = matchesCount;
        findStatus =
          state === S.NOT_FOUND ? "Not found"
          : state === S.WRAPPED ? (previous ? "Continued from the end" : "Continued from the start")
          : state === S.PENDING ? "Searching…"
          : "";
      },
    );
  }

  // Page colors follow the theme and the setting. PDF.js reads them when a document is set, so
  // the document is set again (at the same place). With unsaved annotations that would lose
  // them, so the change then waits until the next save.
  let pageMode = $derived(pdfPageMode());
  $effect(() => {
    void theme.mode;
    void theme.colorTheme;
    void pageMode;
    const colors = pdfPageColors();
    if (!viewer || JSON.stringify(colors) === JSON.stringify(viewer.pageColors ?? null)) return;
    viewer.pageColors = colors as object;
    if (!doc) return;
    if (modified) {
      notify("Page colors change after you save your annotations.");
      return;
    }
    const current = doc;
    viewer.setDocument(null as unknown as PDFDocumentProxy);
    viewer.setDocument(current);
  });

  // Presenting shows one whole page at a time on black; stopping puts the reader's layout back.
  let beforePresenting: { scrollMode: number; spreadMode: number; scale: string } | null = null;
  $effect(() => {
    const on = presenting;
    if (!viewer || !pageCount) return;
    if (on && !beforePresenting) {
      beforePresenting = {
        scrollMode: viewer.scrollMode,
        spreadMode: viewer.spreadMode,
        scale: scalePreset && scalePreset !== "custom" ? scalePreset : String(scale),
      };
      const at = page;
      viewer.scrollMode = 3;
      viewer.spreadMode = 0;
      viewer.currentScaleValue = "page-fit";
      viewer.currentPageNumber = at;
      container.focus();
    } else if (!on && beforePresenting) {
      const back = beforePresenting;
      beforePresenting = null;
      const at = page;
      viewer.scrollMode = back.scrollMode;
      viewer.spreadMode = back.spreadMode;
      viewer.currentScaleValue = back.scale;
      viewer.currentPageNumber = at;
    }
  });

  // While presenting, the pointer hides when it rests.
  let pointerIdle = $state(false);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  function wakePointer() {
    pointerIdle = false;
    clearTimeout(idleTimer);
    if (presenting) idleTimer = setTimeout(() => (pointerIdle = true), 2000);
  }

  /** While presenting, a click turns the page: forward, or back on the left third. */
  function presentClick(event: MouseEvent) {
    if (!presenting || !viewer || editorMode > 0) return;
    if ((event.target as HTMLElement).closest("a, .annotationLayer section, input, textarea, button")) return;
    const r = container.getBoundingClientRect();
    if (event.clientX - r.left < r.width / 3) viewer.previousPage();
    else viewer.nextPage();
  }

  // When the view changes size (the sidebar opens, the window resizes), fitted zooms fit again.
  $effect(() => {
    if (!container) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!container.clientWidth) return; // Hidden.
        if (viewer && pageCount && ["auto", "page-fit", "page-width"].includes(scalePreset)) {
          viewer.currentScaleValue = scalePreset;
        }
      });
    });
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });

  // Hidden for a while, a view drops its drawn pages and PDF.js's cached page data, keeping only
  // the document. Shown again, it draws the pages in view.
  const SUSPEND_AFTER = 30_000;
  $effect(() => {
    if (visible) {
      if (suspended && viewer) {
        suspended = false;
        viewer.update();
      }
      return;
    }
    const timer = setTimeout(suspend, SUSPEND_AFTER);
    return () => clearTimeout(timer);
  });

  let suspended = false;
  function suspend() {
    if (!viewer || !doc) return;
    for (const pageView of (viewer as unknown as { _pages: { reset(): void }[] })._pages) pageView.reset();
    doc.cleanup();
    suspended = true;
  }

  onDestroy(() => {
    destroyed = true;
    comments?.destroy();
    withdrawSaver?.();
    withdrawDriver?.();
    if (viewer) viewer.setDocument(null as unknown as PDFDocumentProxy);
    task?.destroy();
  });

  // Navigation

  function goTo(n: number) {
    if (!viewer || !pageCount) return;
    viewer.currentPageNumber = Math.min(pageCount, Math.max(1, Math.round(n)));
  }

  function submitPage() {
    const n = Number(pageText);
    if (Number.isFinite(n)) goTo(n);
    pageText = String(page);
    pageInput?.blur();
  }

  /** Finds the page each outline entry goes to, so the outline can follow the reading. */
  async function mapOutline(pdf: PDFDocumentProxy, items: OutlineNode[]) {
    const entries: { path: number[]; dest: OutlineNode["dest"] }[] = [];
    const walk = (nodes: OutlineNode[], path: number[]) =>
      nodes.forEach((n, i) => {
        entries.push({ path: [...path, i], dest: n.dest });
        walk(n.items, [...path, i]);
      });
    walk(items, []);
    const pages = await Promise.all(
      entries.map(async ({ dest }) => {
        try {
          const explicit = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
          if (!Array.isArray(explicit)) return null;
          const ref = explicit[0];
          if (typeof ref === "number") return ref + 1;
          return (await pdf.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0])) + 1;
        } catch {
          return null;
        }
      }),
    );
    if (doc !== pdf) return;
    outlinePages = entries.flatMap((e, n) => (pages[n] ? [{ path: e.path, page: pages[n] }] : []));
  }

  function goToOutline(item: OutlineNode) {
    if (item.dest) links?.goToDestination(item.dest as string);
  }

  // Zoom

  function setZoom(value: string) {
    if (!viewer) return;
    viewer.currentScaleValue = value;
  }

  function zoomBy(steps: number, origin?: [number, number]) {
    viewer?.updateScale({ steps, origin, drawingDelay: 300 });
  }

  function onwheel(event: WheelEvent) {
    if (!event.ctrlKey || !viewer) return;
    event.preventDefault();
    // Mouse wheels move in steps of about 100; touchpad pinches in small fractions.
    viewer.updateScale({ scaleFactor: Math.exp(-event.deltaY / 300), origin: [event.clientX, event.clientY], drawingDelay: 300 });
  }

  let zoomLabel = $derived(`${Math.round(scale * 100)}%`);

  // Layout

  function setScroll(mode: number) {
    if (viewer) viewer.scrollMode = mode;
    menu = null;
  }

  function setSpread(mode: number) {
    if (viewer) viewer.spreadMode = mode;
    menu = null;
  }

  function rotate() {
    if (viewer) viewer.pagesRotation = (viewer.pagesRotation + 90) % 360;
  }

  // Find

  async function openFind() {
    findOpen = true;
    await tick();
    findInput?.focus();
    findInput?.select();
  }

  function closeFind() {
    findOpen = false;
    bus?.dispatch("findbarclose", { source: null });
    container?.focus();
  }

  function find(again: boolean, previous = false) {
    if (!query) {
      matches = { current: 0, total: 0 };
      findStatus = "";
    }
    bus?.dispatch("find", {
      source: null,
      type: again ? "again" : "",
      query,
      caseSensitive,
      entireWord,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false,
    });
  }

  // Annotation tools (PDF.js's editor). PDF.js's image tool is left out: it did nothing here.

  const tools: { id: keyof Pdfjs["lib"]["AnnotationEditorType"]; label: string; icon: IconName }[] = [
    { id: "NONE", label: "Select", icon: "pointer" },
    { id: "HIGHLIGHT", label: "Highlight", icon: "highlighter" },
    { id: "FREETEXT", label: "Text", icon: "text" },
    { id: "INK", label: "Draw", icon: "draw" },
  ];

  function setTool(id: keyof Pdfjs["lib"]["AnnotationEditorType"]) {
    if (!viewer || !pdfjs) return;
    const mode = pdfjs.lib.AnnotationEditorType[id];
    viewer.annotationEditorMode = { mode: editorMode === mode && id !== "NONE" ? pdfjs.lib.AnnotationEditorType.NONE : mode };
  }

  /** The PDF with its annotations, as bytes to save. */
  export async function saveBytes(): Promise<Uint8Array | null> {
    return doc ? doc.saveDocument() : null;
  }

  // For checking saves from the console during development; release builds drop this.
  if (import.meta.env.DEV) (globalThis as unknown as { __expediteSave: typeof saveBytes }).__expediteSave = saveBytes;

  // Keys

  function typing(target: EventTarget | null) {
    const el = target as HTMLElement | null;
    return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
  }

  function onkeydown(event: KeyboardEvent) {
    if (!viewer || !active || !visible || event.defaultPrevented) return;
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === "p") {
      event.preventDefault();
      print();
    } else if (ctrl && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (event.shiftKey) saveCopy();
      else if (modified) save();
    } else if (ctrl && event.key.toLowerCase() === "f") {
      event.preventDefault();
      openFind();
    } else if (event.key === "F3" || (ctrl && event.key.toLowerCase() === "g")) {
      event.preventDefault();
      if (!findOpen) openFind();
      else find(true, event.shiftKey);
    } else if (ctrl && (event.key === "=" || event.key === "+")) {
      event.preventDefault();
      zoomBy(1);
    } else if (ctrl && event.key === "-") {
      event.preventDefault();
      zoomBy(-1);
    } else if (ctrl && event.key === "0") {
      event.preventDefault();
      setZoom("auto");
    } else if (event.key === "Escape" && findOpen) {
      event.preventDefault();
      closeFind();
    } else if (typing(event.target)) {
      return;
    } else if (presenting && [" ", "PageDown", "ArrowDown", "Enter"].includes(event.key) && !event.shiftKey) {
      event.preventDefault();
      viewer.nextPage();
    } else if (presenting && (["PageUp", "ArrowUp", "Backspace"].includes(event.key) || (event.key === " " && event.shiftKey))) {
      event.preventDefault();
      viewer.previousPage();
    } else if (event.key === "Home" && !ctrl) {
      event.preventDefault();
      goTo(1);
    } else if (event.key === "End" && !ctrl) {
      event.preventDefault();
      goTo(pageCount);
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      // Page by page, or when the whole page width is in view, arrows turn pages.
      if (scrollMode === 3 || container.scrollWidth <= container.clientWidth) {
        event.preventDefault();
        viewer[event.key === "ArrowRight" ? "nextPage" : "previousPage"]();
      }
    }
  }

  const scrollModes: { mode: number; label: string; icon: IconName }[] = [
    { mode: 0, label: "Vertical", icon: "scroll-vertical" },
    { mode: 2, label: "Wrapped", icon: "scroll-wrapped" },
    { mode: 1, label: "Horizontal", icon: "scroll-horizontal" },
    { mode: 3, label: "Page by page", icon: "scroll-page" },
  ];
  const spreadModes = [
    { mode: 0, label: "Single pages" },
    { mode: 1, label: "Two pages (odd)" },
    { mode: 2, label: "Two pages (even, like a book)" },
  ];
</script>

<svelte:window {onkeydown} onclick={() => (menu = null)} />

<!-- Presenting, the pointer is a laser dot, which stays while it rests; with a drawing tool on,
     it is the tool's pointer, hidden when it rests. -->
<div
  class="reader"
  class:invert={pageMode === "invert"}
  class:presenting
  class:laser={presenting && editorMode <= 0}
  class:idle={presenting && editorMode > 0 && pointerIdle}
  style:--laser-cursor={LASER_CURSOR}
>
  <div class="toolbar" role="toolbar" aria-label="Reader">
    <div class="group">
      <button class="icon-btn" class:on={sidebarOpen} aria-label="Sidebar" title="Pages and outline" onclick={() => (sidebarOpen = !sidebarOpen)}>
        <Icon name="sidebar" />
      </button>
    </div>

    <div class="group">
      <button class="icon-btn" aria-label="Previous page" title="Previous page" disabled={page <= 1} onclick={() => viewer?.previousPage()}>
        <Icon name="chevron-up" />
      </button>
      <button class="icon-btn" aria-label="Next page" title="Next page" disabled={page >= pageCount} onclick={() => viewer?.nextPage()}>
        <Icon name="chevron-down" />
      </button>
      <input
        class="field page"
        bind:this={pageInput}
        bind:value={pageText}
        aria-label="Page number"
        inputmode="numeric"
        onfocus={(e) => e.currentTarget.select()}
        onblur={() => (pageText = String(page))}
        onkeydown={(e) => {
          if (e.key === "Enter") submitPage();
          if (e.key === "Escape") {
            pageText = String(page);
            e.currentTarget.blur();
          }
        }}
      />
      <span class="muted count">of {pageCount || "…"}</span>
    </div>

    <div class="group">
      <button class="icon-btn" aria-label="Zoom out" title="Zoom out (Ctrl+-)" onclick={() => zoomBy(-1)}><Icon name="minus" /></button>
      <select class="field zoom" aria-label="Zoom" value={scalePreset || "custom"} onchange={(e) => setZoom(e.currentTarget.value)}>
        {#each zoomPresets as z (z.value)}<option value={z.value}>{z.label}</option>{/each}
        <option disabled>──────</option>
        {#each zoomSteps as s (s)}<option value={String(s)}>{Math.round(s * 100)}%</option>{/each}
        {#if !scalePreset || !zoomPresets.some((z) => z.value === scalePreset)}
          <option value="custom" hidden>{zoomLabel}</option>
        {/if}
      </select>
      <button class="icon-btn" aria-label="Zoom in" title="Zoom in (Ctrl+=)" onclick={() => zoomBy(1)}><Icon name="plus" /></button>
    </div>

    <div class="group layout-group">
      <div class="menu-anchor">
        <button
          class="icon-btn"
          class:on={menu === "layout"}
          aria-label="Page layout"
          aria-haspopup="menu"
          aria-expanded={menu === "layout"}
          title="Page layout"
          onclick={(e) => {
            e.stopPropagation();
            menu = menu === "layout" ? null : "layout";
          }}
        >
          <Icon name={scrollModes.find((m) => m.mode === scrollMode)?.icon ?? "scroll-vertical"} />
        </button>
        {#if menu === "layout"}
          <div class="menu" role="menu" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.key === "Escape" && (menu = null)}>
            <div class="menu-title">Scrolling</div>
            {#each scrollModes as m (m.mode)}
              <button role="menuitemradio" aria-checked={scrollMode === m.mode} class:on={scrollMode === m.mode} onclick={() => setScroll(m.mode)}>
                <Icon name={m.icon} size={14} />{m.label}
              </button>
            {/each}
            <div class="menu-title">Pages</div>
            {#each spreadModes as m (m.mode)}
              <button role="menuitemradio" aria-checked={spreadMode === m.mode} class:on={spreadMode === m.mode} onclick={() => setSpread(m.mode)}>
                <span class="check">{#if spreadMode === m.mode}<Icon name="check" size={14} />{/if}</span>{m.label}
              </button>
            {/each}
          </div>
        {/if}
      </div>
      <button class="icon-btn" aria-label="Present" title="Present full screen (Ctrl+L)" onclick={() => togglePresentation()}><Icon name="present" /></button>
      <button class="icon-btn rotate" aria-label="Rotate" title="Rotate clockwise" onclick={rotate}><Icon name="rotate" /></button>
    </div>

    <div class="group tools" role="radiogroup" aria-label="Annotation tools">
      {#each tools as t (t.id)}
        {@const on = pdfjs ? editorMode === pdfjs.lib.AnnotationEditorType[t.id] || (t.id === "NONE" && editorMode <= 0) : t.id === "NONE"}
        <button class="icon-btn" class:on role="radio" aria-checked={on} aria-label={t.label} title={t.label} onclick={() => setTool(t.id)}>
          <Icon name={t.icon} />
        </button>
      {/each}
    </div>

    {#if pdfjs && (editorMode === pdfjs.lib.AnnotationEditorType.HIGHLIGHT || editorMode === pdfjs.lib.AnnotationEditorType.INK)}
      {@const tool = editorMode === pdfjs.lib.AnnotationEditorType.HIGHLIGHT ? "highlight" : "ink"}
      <div class="group colors" role="radiogroup" aria-label={tool === "highlight" ? "Highlight color" : "Drawing color"}>
        {#each tool === "highlight" ? HIGHLIGHT_COLORS : INK_COLORS as c (c.value)}
          <button
            class="swatch"
            class:on={toolColors[tool] === c.value}
            role="radio"
            aria-checked={toolColors[tool] === c.value}
            aria-label={c.label}
            title={c.label}
            style:--swatch={c.value}
            onclick={() => pickColor(tool, c.value)}
          ></button>
        {/each}
      </div>
    {/if}

    <div class="spacer"></div>

    <button class="icon-btn" class:on={notesOpen} aria-pressed={notesOpen} aria-label="Notes" title="Annotations in this PDF" onclick={() => (notesOpen = !notesOpen)}>
      <Icon name="notes" />
    </button>
    <button class="icon-btn" class:on={findOpen} aria-label="Find" title="Find (Ctrl+F)" onclick={() => (findOpen ? closeFind() : openFind())}>
      <Icon name="search" />
    </button>
  </div>

  {#if findOpen}
    <div class="findbar" role="search">
      <Icon name="search" size={14} />
      <input
        class="field find"
        bind:this={findInput}
        bind:value={query}
        placeholder="Find in document"
        aria-label="Find in document"
        spellcheck="false"
        oninput={() => find(false)}
        onkeydown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            find(true, e.shiftKey);
          }
        }}
      />
      <button class="icon-btn" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={!query} onclick={() => find(true, true)}><Icon name="chevron-up" /></button>
      <button class="icon-btn" aria-label="Next match" title="Next (Enter)" disabled={!query} onclick={() => find(true)}><Icon name="chevron-down" /></button>
      <button class="icon-btn" class:on={caseSensitive} aria-pressed={caseSensitive} aria-label="Match case" title="Match case" onclick={() => { caseSensitive = !caseSensitive; find(false); }}>
        <Icon name="case" />
      </button>
      <button class="icon-btn" class:on={entireWord} aria-pressed={entireWord} aria-label="Whole words" title="Whole words" onclick={() => { entireWord = !entireWord; find(false); }}>
        <Icon name="whole-word" />
      </button>
      <span class="find-status" role="status">
        {#if query && matches.total}{matches.current} of {matches.total}{/if}
        {#if findStatus}<span class="muted">{matches.total ? " · " : ""}{findStatus}</span>{/if}
      </span>
      <div class="spacer"></div>
      <button class="icon-btn" aria-label="Close find" title="Close (Esc)" onclick={closeFind}><Icon name="x" size={14} /></button>
    </div>
  {/if}

  <div class="body">
    {#if sidebarOpen}
      <aside class="sidebar" style:width="{sidebarWidth}px">
        <PanelResizer panel="sidebar" edge="right" bind:width={sidebarWidth} />
        <div class="tabs" role="tablist">
          <button role="tab" aria-selected={sidebarTab === "pages"} class:on={sidebarTab === "pages"} onclick={() => (sidebarTab = "pages")}>Pages</button>
          <button role="tab" aria-selected={sidebarTab === "outline"} class:on={sidebarTab === "outline"} onclick={() => (sidebarTab = "outline")}>Outline</button>
        </div>
        <div class="side-scroll" role="tabpanel">
          {#if sidebarTab === "pages" && doc}
            <Thumbnails {doc} current={page} {rotation} onGo={goTo} />
          {:else if sidebarTab === "outline"}
            {#if outline.length}
              <Outline items={outline} onGo={goToOutline} current={outlineHere} />
            {:else}
              <p class="muted empty">This document has no outline.</p>
            {/if}
          {/if}
        </div>
      </aside>
    {/if}

    <div class="stage">
      <!-- PDF.js needs an absolutely positioned, scrolling container with the viewer inside. -->
      <div class="container" bind:this={container} tabindex="-1" {onwheel} onclick={presentClick} onpointermove={wakePointer} oncontextmenu={pageMenu} role="presentation">
        <div class="pdfViewer"></div>
      </div>
      {#if loading && !failed}
        <div class="overlay muted" role="status">Opening {file.name}…</div>
      {/if}
      {#if printing}
        <div class="printing" role="status">
          <span>Preparing {printing.total === 1 ? "the page" : "pages"} for printing… {printing.done} of {printing.total}</span>
          <button class="btn" onclick={() => printing && (printing.cancelled = true)}>Cancel</button>
        </div>
      {/if}
      {#if failed}
        <div class="overlay" role="alert"><Icon name="alert" /> {failed}</div>
      {/if}
      <!-- Always in the page, as PDF.js links each Comment button to it. -->
      <div
        class="comment-box"
        role="dialog"
        aria-label={commentBox?.text ? "Edit comment" : "Add a comment"}
        hidden={!commentBox}
        bind:this={commentBoxEl}
        style:left="{commentBox?.left ?? 0}px"
        style:top="{commentBox?.top ?? 0}px"
        style:--note={commentBox?.color ?? "var(--accent)"}
      >
        {#if commentBox}
          <div class="comment-title">{commentBox.text ? "Edit comment" : "Add a comment"}</div>
          <textarea
            class="field"
            bind:this={commentInput}
            bind:value={commentBox.value}
            placeholder="Write a comment"
            rows="4"
            style:height={commentBox.height ? `${Math.max(80, commentBox.height)}px` : undefined}
            onkeydown={commentKeys}
          ></textarea>
          <div class="comment-actions">
            <span class="muted hint">Ctrl+Enter to save</span>
            <button class="btn" onclick={() => comments?.cancel()}>Cancel</button>
            <button class="btn primary" disabled={commentBox.value === commentBox.text} onclick={() => comments?.save(commentBox!.value)}>
              {commentBox.text ? "Save" : "Add"}
            </button>
          </div>
        {/if}
      </div>
      {#if passwordPrompt}
        <form
          class="password"
          onsubmit={(e) => {
            e.preventDefault();
            passwordPrompt?.submit(password);
          }}
        >
          <label for="pdf-password">{passwordPrompt.retry ? "That password is not right. Try again:" : "This PDF needs a password:"}</label>
          <!-- svelte-ignore a11y_autofocus -->
          <input id="pdf-password" class="field" type="password" bind:value={password} autofocus />
          <button class="btn primary" type="submit">Open</button>
        </form>
      {/if}
    </div>

    {#if notesOpen}
      <aside class="notes-panel" aria-label="Notes" style:width="{notesWidth}px">
        <PanelResizer panel="notes" edge="left" bind:width={notesWidth} />
        <header>
          <h2>Notes{#if annotations?.length} <span class="count">{annotations.length}</span>{/if}</h2>
          <button class="icon-btn" aria-label="Close notes" title="Close" onclick={() => (notesOpen = false)}><Icon name="x" size={13} /></button>
        </header>
        <div class="notes-scroll">
          <AnnotationList items={annotations} loading={annotationsLoading} {modified} onGo={goToAnnotation} />
        </div>
      </aside>
    {/if}
  </div>
</div>

<style>
  .reader {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    container-type: inline-size;
  }

  /* In narrow panes, the toolbar keeps what is used most. */
  @container (max-width: 560px) {
    .tools,
    .colors,
    .rotate {
      display: none !important;
    }
  }

  @container (max-width: 420px) {
    .count,
    .layout-group {
      display: none !important;
    }

    .zoom {
      width: 84px !important;
    }
  }

  .toolbar,
  .findbar {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
    min-height: 38px;
    padding: 0 8px;
    border-bottom: 1px solid var(--line);
    background: var(--panel);
    overflow-x: auto;
    scrollbar-width: none;
  }

  .swatch {
    width: 18px;
    height: 18px;
    margin: 0 2px;
    padding: 0;
    border: 1px solid color-mix(in srgb, var(--fg) 30%, transparent);
    border-radius: 50%;
    background: var(--swatch);
    box-shadow: 0 0 0 2px transparent;
  }

  .swatch:hover {
    box-shadow: 0 0 0 2px var(--hover);
  }

  .swatch.on {
    box-shadow:
      0 0 0 2px var(--bg),
      0 0 0 4px var(--accent);
  }

  .group {
    display: flex;
    align-items: center;
    gap: 2px;
    padding-right: 6px;
    margin-right: 2px;
    border-right: 1px solid var(--line);
  }

  .spacer {
    flex: 1;
  }

  .page {
    width: 48px;
    height: 26px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .count {
    padding: 0 4px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .zoom {
    width: 112px;
    height: 26px;
    padding: 0 4px;
  }

  .menu-anchor {
    position: relative;
  }

  .menu {
    position: fixed;
    z-index: 20;
    display: flex;
    flex-direction: column;
    min-width: 220px;
    margin-top: 4px;
    padding: 4px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--raised);
    box-shadow: var(--shadow);
  }

  .menu-title {
    padding: 6px 8px 2px;
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
  }

  .menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 28px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    text-align: left;
  }

  .menu button:hover {
    background: var(--hover);
  }

  .menu button.on {
    color: var(--accent);
    font-weight: 600;
  }

  .check {
    display: inline-grid;
    width: 14px;
  }

  .findbar {
    gap: 6px;
    background: var(--bg);
  }

  .find {
    width: min(320px, 40vw);
    height: 26px;
  }

  .find-status {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .body {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  /* pdf_viewer.css styles a .sidebar of its own (rounded, shadowed, padded), and once a PDF is
     open its styles apply everywhere: these undo them. */
  .sidebar {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: none;
    min-width: 0;
    max-width: 45%;
    padding: 0;
    border: 0;
    border-right: 1px solid var(--line);
    border-radius: 0;
    box-shadow: none;
    backdrop-filter: none;
    background: var(--panel);
  }

  .tabs {
    display: flex;
    gap: 2px;
    padding: 6px 6px 0;
    border-bottom: 1px solid var(--line);
  }

  .tabs button {
    flex: 1;
    height: 28px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--muted);
  }

  .tabs button.on {
    border-bottom-color: var(--accent);
    color: var(--fg);
    font-weight: 600;
  }

  .side-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 4px;
  }

  .empty {
    padding: 12px;
  }


  /* Notes: their own panel on the right. */
  .notes-panel {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: none;
    max-width: 45%;
    border-left: 1px solid var(--line);
    background: var(--panel);
  }

  .notes-panel header {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
    height: 36px;
    padding: 0 4px 0 12px;
    border-bottom: 1px solid var(--line);
  }

  .notes-panel h2 {
    flex: 1;
    margin: 0;
    font-size: 13px;
  }

  .notes-panel .count {
    color: var(--muted);
    font-weight: 400;
  }

  .notes-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 4px;
  }

  /* In a narrow pane, the panel floats over the page instead of squeezing it. */
  @container (max-width: 620px) {
    .notes-panel {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      z-index: 8;
      max-width: calc(100% - 48px);
      box-shadow: var(--shadow);
    }
  }

  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .container {
    position: absolute;
    inset: 0;
    overflow: auto;
    outline: none;
    background: var(--bg);
    user-select: text;
    -webkit-user-select: text;
  }

  .overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    pointer-events: none;
  }

  .printing {
    position: absolute;
    top: 16px;
    left: 50%;
    translate: -50% 0;
    z-index: 15;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 8px 8px 14px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--raised);
    box-shadow: var(--shadow);
    font-variant-numeric: tabular-nums;
  }

  .password {
    position: absolute;
    top: 30%;
    left: 50%;
    translate: -50% 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(320px, 90%);
    padding: 16px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--raised);
    box-shadow: var(--shadow);
  }

  /* Presenting: the page alone, on black. */
  .presenting > .toolbar,
  .presenting > .findbar,
  .presenting .sidebar,
  .presenting .notes-panel {
    display: none;
  }

  .presenting .container {
    background: #000;
  }

  .presenting .container :global(.pdfViewer .page) {
    margin: 0 auto;
    box-shadow: none;
  }

  .presenting.idle .container {
    cursor: none;
  }

  .laser .container,
  .laser .container :global(*) {
    cursor: var(--laser-cursor) !important;
  }

  /* Invert: pages turn light-on-dark, with hues kept (images invert too). */
  .invert .container :global(.pdfViewer .canvasWrapper) {
    filter: invert(0.9) hue-rotate(180deg);
  }

  /* PDF.js's pages: a little room around them, and its page shadow in the theme's line color. */
  /* PDF.js's pop-up on a selected annotation, and its comments, in the app's type. (Inherited
     from the page, the line height was so tall that the pop-up's icons fell out of their buttons.) */
  .container {
    /* Set by Firefox's viewer.css, which Expedite does not load. */
    --comment-edit-button-icon: url(/pdfjs/images/comment-editButton.svg);
  }

  /* A comment, in the app's colors (the background is tinted with the annotation's color). */
  .container :global(.commentPopup) {
    --comment-fg-color: var(--fg);
    --comment-date-fg-color: var(--muted);
    --comment-bg-color: var(--raised);
    --comment-border-color: var(--line);
    --divider-color: var(--line);
    color: var(--fg);
  }

  /* PDF.js hides these with a class that Firefox's viewer.css styles. */
  .container :global(:is(.commentPopup, .commentPopupButtons, .annotationCommentButton).hidden) {
    display: none !important;
  }

  /* The comment's Edit and Delete buttons. Firefox colors them in viewer.css; without it the
     icons vanished when pointed at. */
  .container :global(.commentPopup) {
    --button-comment-hover-bg: color-mix(in srgb, var(--fg) 12%, transparent);
    --button-comment-active-bg: color-mix(in srgb, var(--fg) 20%, transparent);
    --button-comment-hover-color: var(--fg);
    --button-comment-active-color: var(--fg);
  }

  .container :global(.commentPopup .commentPopupButtons > button::before) {
    background-color: var(--fg);
  }

  /* The marker by an annotation with a comment. The page under it may be white or dark (the
     theme's), so it is a solid chip in the accent color, edged dark and ringed light to stand out on either.
     (PDF.js tints it with the annotation's color, which faded into light pages.) */
  .container :global(:is(.annotationLayer, .annotationEditorLayer) .annotationCommentButton) {
    /* A dark edge shows on light pages, the light ring on dark ones. */
    border: 1px solid rgb(0 0 0 / 0.4);
    background-color: var(--accent) !important;
    box-shadow:
      0 0 0 1.5px rgb(255 255 255 / 0.75),
      0 1px 4px rgb(0 0 0 / 0.45);
  }

  .container :global(:is(.annotationLayer, .annotationEditorLayer) .annotationCommentButton::before) {
    background-color: var(--accent-fg) !important;
  }

  .container :global(:is(.annotationLayer, .annotationEditorLayer) .annotationCommentButton:hover) {
    filter: brightness(1.12);
  }

  .container :global(:is(.annotationLayer, .annotationEditorLayer) .annotationCommentButton.selected) {
    box-shadow:
      0 0 0 1.5px rgb(255 255 255 / 0.75),
      0 0 0 3.5px var(--accent),
      0 1px 4px rgb(0 0 0 / 0.45);
  }

  .container :global(:is(.editToolbar, .commentPopup, .annotationCommentButton)) {
    font-family: var(--font-ui);
    font-size: 13px;
    line-height: normal;
  }

  .comment-box {
    position: fixed;
    /* Above the pages and anything PDF.js puts on them. */
    z-index: 1000;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 320px;
    padding: 10px;
    border: 1px solid var(--line);
    border-top: 3px solid var(--note);
    border-radius: 10px;
    background: var(--raised);
    box-shadow: 0 8px 28px rgb(0 0 0 / 0.25);
  }

  .comment-box[hidden] {
    display: none;
  }

  .comment-title {
    font-weight: 600;
  }

  .comment-box textarea {
    height: auto;
    min-height: 80px;
    padding: 6px 8px;
    resize: vertical;
    font: inherit;
  }

  .comment-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }

  .comment-actions .hint {
    margin-right: auto;
    font-size: 12px;
  }

  .container :global(.pdfViewer .page) {
    border: 0;
    margin: 12px auto;
    box-shadow: 0 0 0 1px var(--line), var(--shadow);
  }

  .container :global(.pdfViewer.scrollHorizontal .page),
  .container :global(.pdfViewer.scrollWrapped .page) {
    margin: 12px 6px;
  }
</style>
