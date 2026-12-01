// Opening documents: the Open dialog, files dropped on the window, and files from the command
// line. Each open document can read any range of its bytes, which is all PDF.js needs.
//
// In Tauri, bytes come from the backend's `expedite` scheme with HTTP range requests (see
// src-tauri/src/files.rs). In a normal browser during development, they come from a File.

import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { inTauri } from "./api";

export type Kind = "pdf" | "epub" | "mobi" | "azw3" | "fb2" | "fbz" | "cbz";

export const KINDS: Kind[] = ["pdf", "epub", "mobi", "azw3", "fb2", "fbz", "cbz"];

export interface DocFile {
  /** Unique while Expedite runs. */
  key: string;
  /** The backend's id for the file, for reading and saving it; none in the development browser. */
  fileId?: number;
  name: string;
  /** Full path on disk; empty in the development browser. */
  path: string;
  kind: Kind;
  size: number;
  /** Last modified, in ms since the Unix epoch. */
  modified: number;
  /** Bytes from `begin` up to, but not including, `end`. */
  read(begin: number, end: number): Promise<Uint8Array>;
  /** The whole file, as a File (for readers that need one). */
  blob(): Promise<File>;
}

interface OpenedFile {
  id: number;
  path: string;
  name: string;
  kind: Kind;
  size: number;
  modified: number;
}

export interface Opened {
  files: DocFile[];
  errors: string[];
}

function fromBackend(file: OpenedFile): DocFile {
  const url = convertFileSrc(String(file.id), "expedite");
  return {
    key: `f${file.id}`,
    fileId: file.id,
    name: file.name,
    path: file.path,
    kind: file.kind,
    size: file.size,
    modified: file.modified,
    async read(begin, end) {
      const res = await fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` }, cache: "no-store" });
      if (!res.ok) throw new Error(`Could not read ${file.name}: ${res.status} ${await res.text()}`);
      return new Uint8Array(await res.arrayBuffer());
    },
    async blob() {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`Could not read ${file.name}: ${res.status} ${await res.text()}`);
      return new File([await res.blob()], file.name);
    },
  };
}

let browserKey = 0;

function fromBrowserFile(file: File): DocFile | null {
  const ext = file.name.split(".").pop()?.toLowerCase() as Kind;
  if (!KINDS.includes(ext)) return null;
  return {
    key: `b${++browserKey}`,
    name: file.name,
    path: "",
    kind: ext,
    size: file.size,
    modified: file.lastModified,
    async read(begin, end) {
      return new Uint8Array(await file.slice(begin, end).arrayBuffer());
    },
    async blob() {
      return file;
    },
  };
}

function wrap(result: { files: OpenedFile[]; errors: string[] }): Opened {
  return { files: result.files.map(fromBackend), errors: result.errors };
}

/** Files dropped on the window or chosen in the browser, during development. */
export function openBrowserFiles(list: FileList | File[]): Opened {
  const files: DocFile[] = [];
  const errors: string[] = [];
  for (const file of Array.from(list)) {
    const doc = fromBrowserFile(file);
    if (doc) files.push(doc);
    else errors.push(`Expedite cannot open this kind of file: ${file.name}`);
  }
  return { files, errors };
}

/** Shows the Open dialog. Choosing nothing gives no files. */
export async function pickFiles(): Promise<Opened> {
  if (inTauri) return wrap(await invoke("pick_files"));
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = KINDS.map((k) => `.${k}`).join(",");
    input.onchange = () => resolve(openBrowserFiles(input.files ?? []));
    input.oncancel = () => resolve({ files: [], errors: [] });
    input.click();
  });
}

/** Files at these paths, as dropped on the window. */
export async function openPaths(paths: string[]): Promise<Opened> {
  return wrap(await invoke("open_files", { paths }));
}

/** Files handed over by a second launch of Expedite while it runs. */
export async function takeWaitingFiles(): Promise<Opened> {
  return wrap(await invoke("take_waiting_files"));
}

/** The files Expedite was started with, as when Windows opens a file with it. */
export async function launchFiles(): Promise<Opened> {
  if (!inTauri) return { files: [], errors: [] };
  return wrap(await invoke("launch_files"));
}

/** Opens File Explorer at a file, with the file selected. */
export async function showInFolder(path: string): Promise<void> {
  if (inTauri && path) await invoke("show_in_folder", { path });
}
