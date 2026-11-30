// The document types Expedite is registered for in Windows (see src-tauri/src/assoc.rs).

import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./api.ts";

export interface FileType {
  kind: string;
  label: string;
  registered: boolean;
}

export async function fileTypes(): Promise<FileType[]> {
  return inTauri ? invoke<FileType[]>("file_types") : [];
}

/** Registers Expedite for a type, or removes it. Gives every type's state after. */
export async function setFileType(kind: string, on: boolean): Promise<FileType[]> {
  return invoke<FileType[]>("set_file_type", { kind, on });
}

/** Opens Windows' Default apps page for Expedite. */
export async function openDefaultApps(): Promise<void> {
  await invoke("open_default_apps");
}
