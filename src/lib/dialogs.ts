// Native dialogs.

import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./api";

/** Asks a yes-or-no question. `ok` labels the button that says yes. */
export async function ask(message: string, ok: string, title = "Expedite"): Promise<boolean> {
  if (!inTauri) return window.confirm(message);
  return invoke<boolean>("ask", { title, message, ok });
}

/** Asks whether to save changes before they would be lost: "yes" (save), "no" or "cancel". */
export async function askSave(name: string): Promise<"yes" | "no" | "cancel"> {
  const message = `Save your annotations in ${name} before closing?`;
  if (!inTauri) return window.confirm(message) ? "no" : "cancel";
  return invoke("ask3", { title: "Expedite", message, yes: "Save", no: "Don't save" });
}
