// Prints a release's notes as the GitHub release shows them: docs/releases/<version>.md, then
// how to install. Its first line, a one-sentence summary, is what Expedite shows when it offers
// the update. The release workflows use this; it fails when the notes are missing.
//
// Usage: node scripts/release-notes.mjs 1.1.1
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const version = (process.argv[2] ?? "").replace(/^v/, "");
const file = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "releases", `${version}.md`);
if (!/^\d+\.\d+\.\d+$/.test(version) || !existsSync(file)) {
  console.error(`No release notes for "${version}": write docs/releases/${version}.md first.`);
  process.exit(1);
}
const notes = readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
console.log(`${notes}

---

**Installing.** Download \`Expedite_${version}_x64-setup.exe\` below and run it. Expedite installs for your user account only. If you already have Expedite, it offers this update by itself.`);
