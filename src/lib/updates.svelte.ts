// Updates from GitHub Releases, through Tauri's updater plugin.
//
// Expedite checks at most once a day, if the user allows it, and never installs anything
// without a click. Updates are signed; the updater refuses anything not signed with Expedite's
// release key (its public key is in tauri.conf.json).

import { api, inTauri } from "./api.ts";

export type UpdateStatus = "idle" | "checking" | "none" | "available" | "downloading" | "error";

export const updates = $state({
  /** Check automatically, once a day. */
  auto: true,
  lastCheck: 0,
  status: "idle" as UpdateStatus,
  version: "",
  notes: "",
  error: "",
  /** Download progress, 0 to 1, while downloading. */
  progress: 0,
  /** The user chose "Later" for this version. */
  dismissed: "",
});

const DAY = 24 * 60 * 60 * 1000;
let pending: import("@tauri-apps/plugin-updater").Update | null = null;

function save() {
  api.setSetting("updates", { auto: updates.auto, lastCheck: updates.lastCheck }).catch(() => {});
}

/** Reads the saved choice and, if allowed and due, checks a little after startup. */
export function initUpdates(saved: unknown) {
  const s = (saved ?? {}) as { auto?: boolean; lastCheck?: number };
  updates.auto = s.auto !== false;
  updates.lastCheck = typeof s.lastCheck === "number" ? s.lastCheck : 0;
  if (inTauri && !import.meta.env.DEV && updates.auto && Date.now() - updates.lastCheck > DAY) {
    setTimeout(() => checkForUpdates(), 8000);
  }
}

export function setAutoUpdates(on: boolean) {
  updates.auto = on;
  save();
}

/** Asks GitHub whether a newer version exists. */
export async function checkForUpdates() {
  if (!inTauri || updates.status === "checking" || updates.status === "downloading") return;
  updates.status = "checking";
  updates.error = "";
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    updates.lastCheck = Date.now();
    save();
    if (update) {
      pending = update;
      updates.version = update.version;
      updates.notes = summary(update.body ?? "");
      updates.status = "available";
    } else {
      updates.status = "none";
    }
  } catch (err) {
    updates.status = "error";
    updates.error = String(err);
  }
}

/** The first line of a release's notes, a one-sentence summary, without Markdown. */
function summary(notes: string): string {
  const first = notes.trim().split(/\n\s*\n/)[0] ?? "";
  const text = first.replace(/^[#>*\-\s]+/, "").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  // Releases before 1.1.1 started with how to install, which says nothing here.
  return /^Download /.test(text) ? "" : text;
}

/** Downloads and installs the update, then restarts Expedite. */
export async function installUpdate() {
  if (!pending) return;
  // Installing closes Expedite: unsaved annotations are asked about, and the layout and
  // positions saved, first.
  const { flushSave, settleAll } = await import("./layout.svelte.ts");
  const { flushPositions } = await import("./history.svelte.ts");
  if (!(await settleAll())) return;
  await Promise.all([flushSave(), flushPositions()]);
  updates.status = "downloading";
  updates.progress = 0;
  let total = 0;
  let received = 0;
  try {
    await pending.downloadAndInstall((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      else if (event.event === "Progress") {
        received += event.data.chunkLength;
        updates.progress = total ? received / total : 0;
      }
    });
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (err) {
    updates.status = "error";
    updates.error = String(err);
  }
}
