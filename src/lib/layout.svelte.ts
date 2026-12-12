// Panes and tabs: what is open where. Up to three panes side by side, each with its own tabs.
// The layout is saved (debounced) whenever it changes, and comes back when Expedite starts.

import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./api";
import { openPaths, type DocFile, type Kind } from "./documents";
import { recordOpened, savePosition } from "./history.svelte";

export const MAX_PANES = 3;

/** Where a reader stands in a document. PDFs use the page and the rest as PDF.js reports
 *  them; books use a CFI (an EPUB location) and the fraction read. */
export interface Position {
  page?: number;
  cfi?: string;
  /** 0..1, through the whole book. */
  fraction?: number;
  /** A fitted zoom: "auto", "page-fit", "page-width" or "page-actual". Before 1.1 it could also
   *  be a zoom in percent (see `zoom`). */
  scale?: string | number;
  /** Any other zoom, as a factor (1 is 100%). */
  zoom?: number;
  left?: number;
  top?: number;
  rotation?: number;
  scrollMode?: number;
  spreadMode?: number;
}

/** Which of a view's side panels are open: the left sidebar (and its section) and Notes. */
export interface ViewPanels {
  sidebar?: boolean;
  section?: string;
  notes?: boolean;
  /** The panels' widths in this view, once resized or opened. */
  sidebarWidth?: number;
  notesWidth?: number;
}

export interface Tab {
  id: string;
  /** "start" is a new tab showing the start page. */
  kind: Kind | "start";
  path: string;
  name: string;
  position?: Position;
  panels?: ViewPanels;
  // The rest is not saved.
  /** The document's entry in the history, once known. */
  docId: number | null;
  file: DocFile | null;
  /** The file could not be found when the tab was restored. */
  missing: boolean;
  /** Has unsaved annotations; such a tab is never unloaded. */
  modified: boolean;
  /** Its view exists (it was shown and has not been unloaded since). */
  loaded: boolean;
  /** When it was last hidden, for suspending and unloading (ms, performance.now()). */
  hiddenAt: number;
}

export interface Pane {
  id: string;
  tabs: Tab[];
  active: string | null;
  /** Share of the window's width, 0..1. */
  size: number;
}

let counter = 0;
const newId = (prefix: string) => `${prefix}${++counter}`;

function startTab(): Tab {
  return { id: newId("t"), kind: "start", path: "", name: "New tab", docId: null, file: null, missing: false, modified: false, loaded: true, hiddenAt: 0 };
}

function fileTab(file: DocFile, position?: Position, docId: number | null = null): Tab {
  return { id: newId("t"), kind: file.kind, path: file.path, name: file.name, position, docId, file, missing: false, modified: false, loaded: false, hiddenAt: 0 };
}

function newPane(tabs: Tab[] = [startTab()], size = 1): Pane {
  return { id: newId("p"), tabs, active: tabs[0]?.id ?? null, size };
}

const first = newPane();
export const layout = $state({ panes: [first] as Pane[], focus: first.id });

// Finding things

export function focusedPane(): Pane {
  return layout.panes.find((p) => p.id === layout.focus) ?? layout.panes[0];
}

export function activeTab(pane: Pane = focusedPane()): Tab | undefined {
  return pane.tabs.find((t) => t.id === pane.active);
}

function paneOf(tabId: string): Pane | undefined {
  return layout.panes.find((p) => p.tabs.some((t) => t.id === tabId));
}

// Tabs

export function activate(paneId: string, tabId: string) {
  const pane = layout.panes.find((p) => p.id === paneId);
  if (!pane) return;
  const before = activeTab(pane);
  if (before && before.id !== tabId) before.hiddenAt = performance.now();
  pane.active = tabId;
  const tab = activeTab(pane);
  if (tab) tab.loaded = true;
  layout.focus = paneId;
}

/** The open tab showing the file at `path`, preferring one in `paneId`'s pane. */
function openTabFor(path: string, paneId: string): { pane: Pane; tab: Tab } | undefined {
  if (!path) return;
  const key = path.toLowerCase();
  const matches = layout.panes.flatMap((pane) =>
    pane.tabs.filter((t) => !t.missing && t.kind !== "start" && t.path.toLowerCase() === key).map((tab) => ({ pane, tab })),
  );
  return matches.find((m) => m.pane.id === paneId) ?? matches.find((m) => m.pane.active === m.tab.id) ?? matches[0];
}

/** Opens files as tabs in a pane (the focused one by default), showing the last. Each opens
 *  where it was left last time, and goes to the top of the history. A file that is already
 *  open is not opened again: its tab is shown instead. */
export async function openFiles(files: DocFile[], paneId = layout.focus) {
  const records = await recordOpened(
    files.map((f) => f.path).filter(Boolean),
    true,
  ).catch(() => new Map());
  const pane = layout.panes.find((p) => p.id === paneId) ?? focusedPane();
  let last: Tab | undefined;
  let lastPane = pane;
  for (const file of files) {
    const open = openTabFor(file.path, pane.id);
    if (open) {
      last = open.tab;
      lastPane = open.pane;
      continue;
    }
    lastPane = pane;
    const record = records.get(file.path.toLowerCase());
    const tab = fileTab(file, record?.position ?? undefined, record?.id ?? null);
    const current = activeTab(pane);
    // A new tab's start page gives way to the file opened from it.
    if (current?.kind === "start") pane.tabs[pane.tabs.indexOf(current)] = tab;
    else pane.tabs.splice(current ? pane.tabs.indexOf(current) + 1 : pane.tabs.length, 0, tab);
    pane.active = tab.id;
    last = tab;
  }
  if (last) activate(lastPane.id, last.id);
}

export function newTab(paneId = layout.focus) {
  const pane = layout.panes.find((p) => p.id === paneId) ?? focusedPane();
  const tab = startTab();
  const current = activeTab(pane);
  pane.tabs.splice(current ? pane.tabs.indexOf(current) + 1 : pane.tabs.length, 0, tab);
  activate(pane.id, tab.id);
}

interface Closed {
  tab: Tab;
  paneIndex: number;
  index: number;
}
const closed: Closed[] = [];

export function closeTab(tabId: string) {
  const pane = paneOf(tabId);
  if (!pane) return;
  if (presentation.tabId === tabId) presentation.tabId = null;
  const index = pane.tabs.findIndex((t) => t.id === tabId);
  const [tab] = pane.tabs.splice(index, 1);
  if (tab.kind !== "start") {
    closed.push({ tab: { ...tab, loaded: false, modified: false }, paneIndex: layout.panes.indexOf(pane), index });
    if (closed.length > 20) closed.shift();
  }
  if (pane.tabs.length === 0) {
    // The last tab of a pane closes the pane, unless it is the only one.
    if (layout.panes.length > 1) return removePane(pane.id);
    pane.tabs.push(startTab());
  }
  if (pane.active === tabId) {
    const next = pane.tabs[Math.min(index, pane.tabs.length - 1)];
    activate(pane.id, next.id);
  }
}

export function reopenClosed() {
  const last = closed.pop();
  if (!last) return;
  const pane = layout.panes[Math.min(last.paneIndex, layout.panes.length - 1)];
  const tab = { ...last.tab, id: newId("t") };
  const current = activeTab(pane);
  if (current?.kind === "start" && pane.tabs.length === 1) pane.tabs = [tab];
  else pane.tabs.splice(Math.min(last.index, pane.tabs.length), 0, tab);
  activate(pane.id, tab.id);
}

/** The next (1) or previous (-1) tab in the focused pane, wrapping round. */
export function cycleTab(step: number) {
  const pane = focusedPane();
  const i = pane.tabs.findIndex((t) => t.id === pane.active);
  const next = pane.tabs[(i + step + pane.tabs.length) % pane.tabs.length];
  if (next) activate(pane.id, next.id);
}

/** The nth tab (1-based) of the focused pane; 9 is always the last. */
export function selectTab(n: number) {
  const pane = focusedPane();
  const tab = n === 9 ? pane.tabs.at(-1) : pane.tabs[n - 1];
  if (tab) activate(pane.id, tab.id);
}

// Panes

function removePane(paneId: string) {
  const i = layout.panes.findIndex((p) => p.id === paneId);
  if (i < 0 || layout.panes.length === 1) return;
  const [gone] = layout.panes.splice(i, 1);
  stopSync();
  // Its neighbour takes its width.
  layout.panes[Math.max(0, i - 1)].size += gone.size;
  if (layout.focus === paneId) layout.focus = layout.panes[Math.max(0, i - 1)].id;
}

/** A tab's copy, for showing the same document in another pane. */
function copyTab(tab: Tab): Tab {
  return { ...tab, id: newId("t"), loaded: false, modified: false };
}

/**
 * Adds a pane next to `paneId` (`side` 1 for right, 0 for left) holding `tab`. With no tab, it
 * shows a copy of the pane's active tab. Does nothing once there are three panes.
 */
export function split(paneId = layout.focus, side: 0 | 1 = 1, tab?: Tab): Pane | undefined {
  if (layout.panes.length >= MAX_PANES) return;
  const i = layout.panes.findIndex((p) => p.id === paneId);
  if (i < 0) return;
  const source = layout.panes[i];
  const current = activeTab(source);
  const content = tab ?? (current && current.kind !== "start" ? copyTab(current) : startTab());
  const pane = newPane([content], 0);
  layout.panes.splice(i + side, 0, pane);
  equalize();
  activate(pane.id, content.id);
  return pane;
}

export function equalize() {
  for (const p of layout.panes) p.size = 1 / layout.panes.length;
}

export function focusPane(index: number) {
  const pane = layout.panes[index];
  if (pane) layout.focus = pane.id;
}

/** Moves the divider after pane `index` so that pane takes `size` of the width (shared with the next). */
export function resizeAt(index: number, size: number) {
  const a = layout.panes[index];
  const b = layout.panes[index + 1];
  if (!a || !b) return;
  const total = a.size + b.size;
  const min = 0.15;
  a.size = Math.min(total - min, Math.max(min, size));
  b.size = total - a.size;
}

/**
 * Moves a tab to another place: into `toPane` at `index`, or into a new pane beside it
 * (`side` 0 for left, 1 for right). Copying (with Ctrl) leaves the original where it was.
 */
export function moveTab(tabId: string, target: { pane: string; index?: number; side?: 0 | 1 }, copy = false) {
  const from = paneOf(tabId);
  const to = layout.panes.find((p) => p.id === target.pane);
  if (!from || !to) return;
  const tab = from.tabs.find((t) => t.id === tabId)!;

  if (target.side !== undefined) {
    if (layout.panes.length >= MAX_PANES) return;
    // Splitting a pane's only tab off itself would leave it empty: nothing to do.
    if (!copy && from === to && from.tabs.length === 1) return;
    const moving = copy ? copyTab(tab) : tab;
    if (!copy) detach(from, tab);
    const toIndex = layout.panes.indexOf(to);
    const pane = newPane([moving], 0);
    layout.panes.splice(toIndex + target.side, 0, pane);
    if (!copy && from.tabs.length === 0) removePane(from.id);
    equalize();
    activate(pane.id, moving.id);
    return;
  }

  const moving = copy ? copyTab(tab) : tab;
  let index = target.index ?? to.tabs.length;
  if (!copy) {
    const oldIndex = from.tabs.indexOf(tab);
    if (from === to && oldIndex < index) index--;
    detach(from, tab);
  }
  // A lone start page in the target gives way.
  if (to.tabs.length === 1 && to.tabs[0].kind === "start" && to !== from) {
    to.tabs = [moving];
  } else {
    to.tabs.splice(Math.min(index, to.tabs.length), 0, moving);
  }
  if (!copy && from !== to && from.tabs.length === 0) removePane(from.id);
  activate(to.id, moving.id);
}

/** Takes a tab out of its pane, choosing the pane's next active tab. */
function detach(pane: Pane, tab: Tab) {
  const i = pane.tabs.indexOf(tab);
  pane.tabs.splice(i, 1);
  if (pane.active === tab.id) pane.active = pane.tabs[Math.min(i, pane.tabs.length - 1)]?.id ?? null;
}

// Positions and state reported by views

export function setPosition(tabId: string, position: Position) {
  const tab = paneOf(tabId)?.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  tab.position = position;
  if (tab.docId !== null) savePosition(tab.docId, position);
  follow(tab, position);
}

/** The tab, wherever it is. */
export function findTab(tabId: string): Tab | undefined {
  return paneOf(tabId)?.tabs.find((t) => t.id === tabId);
}

/** A view's side panels changed; they are saved with the session. */
export function setPanels(tabId: string, panels: ViewPanels) {
  const tab = paneOf(tabId)?.tabs.find((t) => t.id === tabId);
  if (tab) tab.panels = { ...panels };
}

export function setModified(tabId: string, modified: boolean) {
  const tab = paneOf(tabId)?.tabs.find((t) => t.id === tabId);
  if (tab) tab.modified = modified;
}

/** Unloads tabs hidden for longer than `after` ms (keeping their position), unless they have
 *  unsaved changes. Their view comes back, at the same place, when shown. */
export function unloadIdle(after: number) {
  const now = performance.now();
  for (const pane of layout.panes) {
    for (const tab of pane.tabs) {
      if (tab.id !== pane.active && tab.loaded && !tab.modified && tab.kind !== "start" && now - tab.hiddenAt > after) {
        tab.loaded = false;
      }
    }
  }
}

// Saving and restoring

interface SavedTab {
  kind: Tab["kind"];
  path: string;
  name: string;
  position?: Position;
  panels?: ViewPanels;
}

interface SavedLayout {
  version: 1;
  focus: number;
  panes: { size: number; active: number; tabs: SavedTab[] }[];
  /** Synced scrolling, if on: how, and where each pane's shown tab stood when linked. */
  sync?: { mode: SyncMode; anchors: (Position | null)[] };
}

function snapshot(): SavedLayout {
  return {
    version: 1,
    focus: Math.max(0, layout.panes.findIndex((p) => p.id === layout.focus)),
    panes: layout.panes.map((p) => ({
      size: p.size,
      active: Math.max(0, p.tabs.findIndex((t) => t.id === p.active)),
      tabs: p.tabs.map((t) => ({
        kind: t.kind,
        path: t.path,
        name: t.name,
        position: t.position ? { ...t.position } : undefined,
        panels: t.panels ? { ...t.panels } : undefined,
      })),
    })),
    sync: sync.on
      ? {
          mode: sync.mode,
          anchors: layout.panes.map((p) => {
            const at = p.active ? anchors.get(p.active) : undefined;
            return at ? { ...at } : null;
          }),
        }
      : undefined,
  };
}

/** Restores the saved layout. Files are registered again; ones that are gone show as missing.
 *  Only the active tab of each pane loads now; the others load when shown. */
export async function restore(saved: unknown): Promise<void> {
  const s = saved as SavedLayout | null;
  if (!s || s.version !== 1 || !Array.isArray(s.panes) || !s.panes.length) return;
  const paths = [...new Set(s.panes.flatMap((p) => p.tabs.filter((t) => t.kind !== "start" && t.path).map((t) => t.path)))];
  const opened = paths.length && inTauri ? await openPaths(paths) : { files: [], errors: [] };
  const byPath = new Map(opened.files.map((f) => [f.path.toLowerCase(), f]));

  const panes: Pane[] = s.panes.slice(0, MAX_PANES).map((p) => {
    const tabs: Tab[] = p.tabs.map((t) => {
      if (t.kind === "start") return startTab();
      const file = byPath.get(t.path.toLowerCase()) ?? null;
      if (file) return { ...fileTab(file, t.position), panels: t.panels };
      return { id: newId("t"), kind: t.kind, path: t.path, name: t.name, position: t.position, panels: t.panels, docId: null, file: null, missing: true, modified: false, loaded: false, hiddenAt: 0 };
    });
    if (!tabs.length) tabs.push(startTab());
    const pane = newPane(tabs, p.size);
    pane.active = tabs[Math.min(p.active, tabs.length - 1)].id;
    return pane;
  });
  // Their entries in the history, without moving them up it; and, for a tab saved without a
  // position, the one the history has.
  const records = await recordOpened(opened.files.map((f) => f.path), false).catch(() => new Map());
  for (const tab of panes.flatMap((p) => p.tabs)) {
    const record = tab.path ? records.get(tab.path.toLowerCase()) : undefined;
    if (!record) continue;
    tab.docId = record.id;
    tab.position ??= record.position ?? undefined;
  }

  const total = panes.reduce((n, p) => n + p.size, 0) || 1;
  for (const p of panes) p.size = p.size / total;
  layout.panes = panes;
  const focus = panes[Math.min(s.focus, panes.length - 1)];
  layout.focus = focus.id;
  for (const p of panes) {
    const t = activeTab(p);
    if (t) t.loaded = true;
  }
  if (s.sync && panes.length > 1 && (s.sync.mode === "page" || s.sync.mode === "position")) {
    anchors.clear();
    panes.forEach((p, i) => {
      const at = s.sync!.anchors?.[i];
      if (at && p.active) anchors.set(p.active, { ...at });
    });
    sync.mode = s.sync.mode;
    sync.on = true;
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let lastSaved = "";

/** Saves the layout after changes settle. Call from an effect that reads `layout`. */
export function scheduleSave() {
  const json = JSON.stringify(snapshot());
  if (json === lastSaved) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    lastSaved = json;
    if (inTauri) invoke("save_session", { layout: JSON.parse(json) }).catch((err) => console.error(err));
  }, 600);
}

/** Saves the layout, and where the window is, now (before Expedite closes). */
export async function flushSave() {
  clearTimeout(saveTimer);
  const json = JSON.stringify(snapshot());
  lastSaved = json;
  if (!inTauri) return;
  await Promise.all([
    invoke("save_session", { layout: JSON.parse(json) }).catch((err) => console.error(err)),
    invoke("save_window_state").catch((err) => console.error(err)),
  ]);
}

export async function loadSession(): Promise<unknown> {
  return inTauri ? invoke("load_session") : null;
}

// Unsaved changes

/** What a view offers to save: its changes (so closing can save them first), a copy, or its
 *  notes. The app menu uses these for the shown tab. */
export interface Saver {
  /** Saves; false when it did not (cancelled or failed). */
  save(): Promise<boolean>;
  saveCopy?(): Promise<void>;
  exportNotes?(): Promise<void>;
  print?(): Promise<void>;
}

/** What the focused pane's shown tab can do now, for the app menu. */
export function activeActions() {
  const tab = activeTab();
  const saver = tab ? savers.get(tab.id) : undefined;
  return {
    tab,
    save: tab?.modified && saver ? () => saver.save() : null,
    saveCopy: saver?.saveCopy ? () => saver.saveCopy!() : null,
    exportNotes: saver?.exportNotes ? () => saver.exportNotes!() : null,
    print: saver?.print ? () => saver.print!() : null,
  };
}

const savers = new Map<string, Saver>();

/** A view offers to save its tab's changes. Returns the function that withdraws the offer. */
export function registerSaver(tabId: string, saver: Saver): () => void {
  savers.set(tabId, saver);
  return () => {
    if (savers.get(tabId) === saver) savers.delete(tabId);
  };
}

/** Asks about a tab's unsaved changes, saving them if asked to. False means stop. */
async function settle(tab: Tab): Promise<boolean> {
  if (!tab.modified) return true;
  const pane = layout.panes.find((p) => p.tabs.includes(tab));
  if (pane) activate(pane.id, tab.id);
  const { askSave } = await import("./dialogs");
  const answer = await askSave(tab.name);
  if (answer === "cancel") return false;
  if (answer === "no") return true;
  return (await savers.get(tab.id)?.save()) ?? false;
}

/** Closes a tab, asking first when it has unsaved changes. */
export async function requestCloseTab(tabId: string): Promise<boolean> {
  const tab = findTab(tabId);
  if (!tab) return true;
  if (!(await settle(tab))) return false;
  closeTab(tabId);
  return true;
}

/** Before Expedite closes: asks about each tab with unsaved changes. False means stay open. */
export async function settleAll(): Promise<boolean> {
  for (const tab of layout.panes.flatMap((p) => p.tabs)) {
    if (!(await settle(tab))) return false;
  }
  return true;
}

// Synced scrolling: while linked, moving in one pane moves the others. The pane the reader is
// using leads; the shown tab of each other pane follows, by the same number of pages from where
// each stood when they were linked ("page"), or to the same fraction through its document
// ("position").

export type SyncMode = "page" | "position";

export const sync = $state({ on: false, mode: "page" as SyncMode });

/** What a view offers, so others can move it. */
export interface Driver {
  goToPage(page: number): void;
  goToFraction(fraction: number): void;
}

const drivers = new Map<string, Driver>();
/** Where each tab stood when the panes were linked (or when it was first seen since). */
const anchors = new Map<string, Position>();

export function registerDriver(tabId: string, driver: Driver): () => void {
  drivers.set(tabId, driver);
  return () => {
    if (drivers.get(tabId) === driver) drivers.delete(tabId);
  };
}

function shownTabs(): Tab[] {
  return layout.panes.map((p) => activeTab(p)).filter((t): t is Tab => !!t && t.kind !== "start");
}

/** Links or unlinks the panes. By page when all hold PDFs, else by position. */
export function toggleSync() {
  if (sync.on) return stopSync();
  if (layout.panes.length < 2) return;
  anchors.clear();
  const tabs = shownTabs();
  for (const t of tabs) if (t.position) anchors.set(t.id, { ...t.position });
  sync.mode = tabs.every((t) => t.kind === "pdf") ? "page" : "position";
  sync.on = true;
}

export function stopSync() {
  sync.on = false;
  anchors.clear();
}

/** Called when a tab's position changes; moves the other panes when it leads. */
function follow(tab: Tab, position: Position) {
  if (!sync.on) return;
  const pane = layout.panes.find((p) => p.active === tab.id);
  if (!pane || pane.id !== layout.focus) {
    // A follower: the first place it is seen at is where it started.
    if (!anchors.has(tab.id)) anchors.set(tab.id, { ...position });
    return;
  }
  const start = anchors.get(tab.id);
  if (!start) {
    anchors.set(tab.id, { ...position });
    return;
  }
  for (const other of layout.panes) {
    if (other === pane) continue;
    const t = activeTab(other);
    const driver = t && drivers.get(t.id);
    if (!t || !driver) continue;
    if (sync.mode === "page" && position.page !== undefined && start.page !== undefined) {
      const from = anchors.get(t.id)?.page ?? t.position?.page ?? 1;
      driver.goToPage(from + (position.page - start.page));
    } else if (position.fraction !== undefined) {
      driver.goToFraction(position.fraction);
    }
  }
}

// Presentation: one tab, full screen, with nothing around it. Ctrl+L starts and stops it; Escape
// stops it.

export const presentation = $state({ tabId: null as string | null });

/** Presents the focused pane's shown document, or stops presenting. */
export function togglePresentation() {
  if (presentation.tabId) return stopPresentation();
  const tab = activeTab();
  if (!tab || tab.kind === "start" || tab.missing) return;
  presentation.tabId = tab.id;
}

export function stopPresentation() {
  presentation.tabId = null;
}

/** Closes every other tab in the tab's pane, asking first about unsaved changes. */
export async function closeOtherTabs(tabId: string) {
  const pane = paneOf(tabId);
  if (!pane) return;
  for (const t of pane.tabs.filter((t) => t.id !== tabId)) {
    if (!(await requestCloseTab(t.id))) return;
  }
}

/** Closes the tabs to the right of a tab, in its pane. */
export async function closeTabsToRight(tabId: string) {
  const pane = paneOf(tabId);
  if (!pane) return;
  const i = pane.tabs.findIndex((t) => t.id === tabId);
  for (const t of pane.tabs.slice(i + 1)) {
    if (!(await requestCloseTab(t.id))) return;
  }
}

/** Whether a tab was closed that can be opened again. */
export function canReopenClosed(): boolean {
  return closed.length > 0;
}
