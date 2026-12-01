// The history of documents opened: recent files for the start page, where each was left, pins,
// covers, and finding files that moved. Kept by the backend (src-tauri/src/db/documents.rs).

import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { inTauri } from "./api";
import type { Kind } from "./documents";
import type { Position } from "./layout.svelte";

export interface Recent {
  id: number;
  path: string;
  name: string;
  kind: Kind;
  title: string | null;
  author: string | null;
  progress: number | null;
  pinned: boolean;
  lastOpened: number;
  cover: string | null;
  exists: boolean;
}

export interface DocumentRecord {
  path: string;
  id: number;
  position: Position | null;
}

export const history = $state({ items: [] as Recent[], loaded: false });

export async function refreshHistory() {
  if (!inTauri) {
    history.loaded = true;
    return;
  }
  history.items = await invoke<Recent[]>("recent_documents", { limit: 60 });
  history.loaded = true;
}

/** Records that documents are open. `touch` (a file the user opened) puts them at the top of
 *  the history; restoring tabs at start does not. Gives each one's id and last position. */
export async function recordOpened(paths: string[], touch: boolean): Promise<Map<string, DocumentRecord>> {
  if (!inTauri || !paths.length) return new Map();
  const records = await invoke<DocumentRecord[]>("documents_opened", { paths, touch });
  return new Map(records.map((r) => [r.path.toLowerCase(), r]));
}

// Positions are saved a moment after the reader stops moving.
const pending = new Map<number, { timer: ReturnType<typeof setTimeout>; position: Position }>();

function writePosition(id: number, position: Position) {
  pending.delete(id);
  return invoke("save_position", { id, position, progress: position.fraction ?? null }).catch(() => {});
}

export function savePosition(id: number, position: Position) {
  if (!inTauri) return;
  clearTimeout(pending.get(id)?.timer);
  pending.set(id, { timer: setTimeout(() => writePosition(id, position), 800), position });
}

/** Saves the positions still waiting, now (before Expedite closes). */
export async function flushPositions() {
  const waiting = [...pending.entries()];
  for (const [, { timer }] of waiting) clearTimeout(timer);
  await Promise.all(waiting.map(([id, { position }]) => writePosition(id, position)));
}

export async function setDocumentInfo(id: number, title?: string | null, author?: string | null) {
  if (!inTauri || (!title && !author)) return;
  await invoke("set_document_info", { id, title: title ?? null, author: author ?? null });
}

export async function needsCover(id: number): Promise<boolean> {
  return inTauri ? invoke<boolean>("needs_cover", { id }) : false;
}

export async function saveCover(id: number, jpeg: Blob) {
  const bytes = new Uint8Array(await jpeg.arrayBuffer());
  await invoke("save_cover", bytes, { headers: { "x-document": String(id) } });
}

export function coverUrl(name: string): string {
  return `${convertFileSrc("", "expedite")}cover/${name}`;
}

export async function setPinned(id: number, pinned: boolean) {
  const item = history.items.find((i) => i.id === id);
  if (item) item.pinned = pinned;
  await invoke("set_pinned", { id, pinned });
  await refreshHistory();
}

export async function forget(id: number) {
  history.items = history.items.filter((i) => i.id !== id);
  await invoke("forget_document", { id });
}

export async function clearHistory() {
  history.items = [];
  await invoke("clear_history");
}

/** Asks where a missing file went. Gives the updated entry, or null if the user cancelled. */
export async function locate(id: number): Promise<Recent | null> {
  const entry = await invoke<Recent | null>("locate_document", { id });
  if (entry) await refreshHistory();
  return entry;
}

/** "Just now", "5 minutes ago", "Yesterday", or a date. */
export function whenOpened(ms: number, now = Date.now()): string {
  const minutes = Math.round((now - ms) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  const day = new Date(ms);
  const today = new Date(now);
  if (day.toDateString() === today.toDateString()) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const yesterday = new Date(now - 86_400_000);
  if (day.toDateString() === yesterday.toDateString()) return "Yesterday";
  return day.toLocaleDateString(undefined, { day: "numeric", month: "short", year: day.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}
