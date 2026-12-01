import { ApiError, apiFetch } from "./client";

// The owner's spreadsheet import and export. Shapes match server/src/routes/studentImport.ts.

// What an import would create, from the check.
export type ImportSummary = { students: number; newBuildings: number; newRooms: number; newBeds: number };

// One problem in the file: row is the spreadsheet's row number (the header is row 1), or
// null for the whole file.
export type ImportProblem = { row: number | null; message: string };

// One imported student's login, shown once.
export type ImportedLogin = { name: string; email: string; place: string; temporaryPassword: string };

const form = (file: File) => {
  const body = new FormData();
  body.append("file", file);
  return body;
};

// The problems a 422 refusal carries, or null for any other error.
export function importProblems(err: unknown): ImportProblem[] | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null;
  const problems = (err.body as { problems?: ImportProblem[] } | undefined)?.problems;
  return Array.isArray(problems) ? problems : null;
}

// POST /api/students/import/check: checks the file against the hostel; saves nothing.
export async function checkImportFile(file: File): Promise<ImportSummary> {
  return (await apiFetch<{ summary: ImportSummary }>("/api/students/import/check", { method: "POST", body: form(file) }))
    .summary;
}

// POST /api/students/import: imports the file, all or nothing, and returns the logins.
export async function importStudentsFile(file: File): Promise<ImportedLogin[]> {
  return (await apiFetch<{ students: ImportedLogin[] }>("/api/students/import", { method: "POST", body: form(file) }))
    .students;
}

export type ExportStatus = "active" | "former" | "all";

// GET /api/students/export: a plain link, so the browser downloads the file itself.
export const exportUrl = (status: ExportStatus = "active") => `/api/students/export?status=${status}`;

// The empty template with the columns (client/public).
export const TEMPLATE_URL = "/student-import-template.csv";
