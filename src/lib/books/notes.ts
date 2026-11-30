// Highlights and notes in books, kept by the backend (src-tauri/src/db/notes.rs) and never
// written into the book. In the development browser they are kept in memory instead.

import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "#lib/api.ts";

export type NoteColor = "yellow" | "green" | "blue" | "pink";

export const NOTE_COLORS: { id: NoteColor; label: string; hex: string }[] = [
  { id: "yellow", label: "Yellow", hex: "#f2c94c" },
  { id: "green", label: "Green", hex: "#5fcf8a" },
  { id: "blue", label: "Blue", hex: "#5aa9f0" },
  { id: "pink", label: "Pink", hex: "#f27cad" },
];

export const colorHex = (c: string) => NOTE_COLORS.find((n) => n.id === c)?.hex ?? NOTE_COLORS[0].hex;

export interface Note {
  id: number;
  cfi: string;
  color: NoteColor;
  quote: string;
  note: string | null;
  chapter: string | null;
  createdAt: number;
  updatedAt: number;
}

// The development browser's notes, by document key.
const memory = new Map<string, Note[]>();
let memoryId = 0;

function useBackend(document: number | null): document is number {
  return inTauri && document !== null;
}

export async function listNotes(document: number | null, key: string): Promise<Note[]> {
  if (useBackend(document)) return invoke<Note[]>("list_notes", { document });
  return [...(memory.get(key) ?? [])];
}

export async function addNote(
  document: number | null,
  key: string,
  n: { cfi: string; color: NoteColor; quote: string; chapter: string | null; note: string | null },
): Promise<Note> {
  const now = Date.now();
  if (useBackend(document)) {
    const id = await invoke<number>("add_note", { document, ...n });
    return { id, ...n, createdAt: now, updatedAt: now };
  }
  const note: Note = { id: ++memoryId, ...n, createdAt: now, updatedAt: now };
  memory.set(key, [...(memory.get(key) ?? []), note]);
  return note;
}

export async function updateNote(document: number | null, key: string, id: number, color: NoteColor, note: string | null) {
  const clean = note?.trim() || null;
  if (useBackend(document)) return invoke("update_note", { id, color, note: clean });
  memory.set(key, (memory.get(key) ?? []).map((n) => (n.id === id ? { ...n, color, note: clean, updatedAt: Date.now() } : n)));
}

export async function deleteNote(document: number | null, key: string, id: number) {
  if (useBackend(document)) return invoke("delete_note", { id });
  memory.set(key, (memory.get(key) ?? []).filter((n) => n.id !== id));
}

/** The notes as Markdown: title and author, then each highlight as a quote, by chapter. */
export function notesMarkdown(title: string, author: string, notes: Note[]): string {
  const lines = [`# ${title}`, ""];
  if (author) lines.push(`by ${author}`, "");
  let chapter: string | null | undefined;
  for (const n of notes) {
    if (n.chapter !== chapter) {
      chapter = n.chapter;
      lines.push(`## ${chapter || "Untitled"}`, "");
    }
    lines.push(...n.quote.trim().split(/\r?\n/).map((l) => `> ${l}`), "");
    if (n.note) lines.push(n.note.trim(), "");
  }
  return lines.join("\n").trimEnd() + "\n";
}

/** Saves the notes as a Markdown file the user chooses. Gives its path, or null if cancelled. */
export async function exportNotes(title: string, markdown: string): Promise<string | null> {
  if (inTauri) return invoke<string | null>("export_notes", { name: title, markdown });
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title} (notes).md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return a.download;
}
