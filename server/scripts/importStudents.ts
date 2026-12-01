import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Credential } from "../src/services/studentImport";

// The command line's part of the student import: the credentials sheet it writes. The
// import itself is in src/services/studentImport.ts, re-exported here for the script.
export * from "../src/services/studentImport";

// ---- The credentials sheet ----

// Why a sheet may not be written at `file`, or null if it may. Never inside the project
// folder (it could be committed to the public repository), and always a .html file.
export function sheetPathProblem(file: string, projectRoot: string): string | null {
  const full = path.resolve(file);
  if (path.extname(full).toLowerCase() !== ".html") return "The credentials sheet must be a .html file.";
  const relative = path.relative(projectRoot.toLowerCase(), full.toLowerCase());
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
    return "Write the credentials sheet outside the project folder, for example in Documents.";
  }
  return null;
}

// Writes the sheet, refusing to overwrite an existing file.
export async function writeCredentialsSheet(file: string, html: string): Promise<void> {
  try {
    await writeFile(file, html, { flag: "wx" });
  } catch (err) {
    if ((err as { code?: string }).code === "EEXIST") {
      throw new Error("That file already exists. Choose a new name; nothing was imported.");
    }
    throw err;
  }
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

// A printable page: one row per student with the temporary password.
export function credentialsSheetHtml(sheet: Credential[], createdOn: string): string {
  const rows = sheet
    .map(
      (s) =>
        `<tr><td>${escapeHtml(s.name)}</td><td>${escapeHtml(s.place)}</td>` +
        `<td>${escapeHtml(s.email)}</td><td class="pw">${escapeHtml(s.temporaryPassword)}</td></tr>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>HostelConnect temporary passwords</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; color: #111; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; }
  .pw { font-family: ui-monospace, monospace; font-size: 1.1em; letter-spacing: 0.1em; }
  .warn { border: 2px solid #b45309; padding: 0.75rem; margin-bottom: 1rem; }
</style>
</head>
<body>
<h1>HostelConnect temporary passwords</h1>
<p class="warn">Created ${escapeHtml(createdOn)} for ${sheet.length} students. Give each student only their own
password, in person. Each must choose a new password at first login. When everyone has theirs,
destroy this sheet: shred the paper and delete this file.</p>
<table>
<thead><tr><th>Name</th><th>Room</th><th>Email (login)</th><th>Temporary password</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>
`;
}
