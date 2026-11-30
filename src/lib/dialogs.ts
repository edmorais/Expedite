// Native dialogs.

import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./api";

/** Asks a yes-or-no question. `ok` labels the button that says yes. */
export async function ask(message: string, ok: string, title = "Expedite"): Promise<boolean> {
  if (!inTauri) return window.confirm(message);
  return invoke<boolean>("ask", { title, message, ok });
}
