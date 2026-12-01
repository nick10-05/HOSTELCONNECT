import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { hostelToday } from "../lib/dates";
import { parseQuery, sendError } from "../lib/http";
import { hostelWork, requireAuth, requireRole, type AuthDeps } from "../middleware/auth";
import { singleFileUpload } from "../middleware/fileUpload";
import { exportStudentsCsv } from "../services/studentExport";
import {
  ImportRefused,
  checkImport,
  importStudents,
  readStudentsCsv,
  type ImportProblem,
  type ImportRow,
} from "../services/studentImport";

// The owner's spreadsheet import and export (Students page):
//   POST /api/students/import/check  the CSV file, checked against the hostel; saves nothing
//   POST /api/students/import        the same file, imported all or nothing; the logins once
//   GET  /api/students/export        the hostel's students as a CSV download
// The rules are in services/studentImport.ts and services/studentExport.ts. Registered
// before routes/students.ts, so /students/export is not read as a student's id.

// A 300-student file is about 60 KB; this leaves room for long names and notes.
export const IMPORT_MAX_BYTES = 512 * 1024;

// Refusals (422) carry the problems, by row, beside the usual error.
function refuse(res: Response, problems: ImportProblem[]): void {
  res.status(422).json({
    error: { code: "import_refused", message: `${problems.length} problem(s) in the file. Nothing was imported.` },
    problems,
  });
}

// Per address, as in routes/structure.ts.
const limiter = (limit: number) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => sendError(res, 429, "too_many_requests", "Too many tries from here. Try again in 15 minutes."),
  });

const exportSchema = z.object({ status: z.enum(["active", "former", "all"]).default("active") });

// The uploaded file's rows, or null after answering with why it cannot be read.
function rowsFromUpload(req: Request, res: Response): ImportRow[] | null {
  const bytes = req.file?.buffer;
  if (!bytes || bytes.length === 0) {
    sendError(res, 400, "invalid_input", "file: choose the CSV file to upload");
    return null;
  }
  // .xlsx files are zip archives, which start with "PK".
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    refuse(res, [{ row: null, message: "This is an Excel file. In Excel choose Save As, then CSV UTF-8, and upload that file." }]);
    return null;
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Excel's plain "CSV" saves in the computer's old code page, not UTF-8.
    refuse(res, [{ row: null, message: "The file is not saved as UTF-8. In Excel choose Save As, then CSV UTF-8." }]);
    return null;
  }
  let read: ReturnType<typeof readStudentsCsv>;
  try {
    read = readStudentsCsv(text);
  } catch {
    // csv-parse's message can quote the file, which holds phone numbers: not sent back.
    refuse(res, [{ row: null, message: "The file could not be read as CSV. Check for a stray quote mark (\")." }]);
    return null;
  }
  if (read.problems.length) {
    refuse(res, read.problems);
    return null;
  }
  return read.rows;
}

export function studentImportRouter(deps: AuthDeps): Router {
  const { db } = deps;
  const router = Router();
  const auth = requireAuth(deps);
  const isOwner = requireRole("owner");
  const inHostel = hostelWork(db);
  const upload = singleFileUpload({
    field: "file",
    maxBytes: IMPORT_MAX_BYTES,
    fields: 0,
    tooLarge: { code: "file_too_large", what: "The file" },
    usage: "file: send one CSV file, named file",
  });

  // After the session and role checks, so only the owner's uploads are read.
  router.post("/students/import/check", auth, isOwner, limiter(60), upload, async (req, res) => {
    const rows = rowsFromUpload(req, res);
    if (!rows) return;
    try {
      const summary = await checkImport(db, req.user!.id, rows, { hostelId: req.user!.hostelId });
      res.json({ summary });
    } catch (err) {
      if (err instanceof ImportRefused) return refuse(res, err.problems);
      throw err;
    }
  });

  router.post("/students/import", auth, isOwner, limiter(10), upload, async (req, res) => {
    const rows = rowsFromUpload(req, res);
    if (!rows) return;
    try {
      const students = await importStudents(db, req.user!.id, rows, { hostelId: req.user!.hostelId });
      // Who and how many, never names or numbers: host logs are not private.
      console.log(`Student import: hostel ${req.user!.hostelId}, owner ${req.user!.id}, ${students.length} students.`);
      // The temporary passwords, shown once: no browser or proxy may keep them.
      res.set("Cache-Control", "no-store");
      res.status(201).json({ students });
    } catch (err) {
      if (err instanceof ImportRefused) return refuse(res, err.problems);
      throw err;
    }
  });

  router.get("/students/export", auth, isOwner, limiter(30), async (req, res) => {
    const query = parseQuery(exportSchema, req, res);
    if (!query) return;
    const { csv, count } = await inHostel(req, (tx) => exportStudentsCsv(tx, query.status));
    console.log(`Student export: hostel ${req.user!.hostelId}, owner ${req.user!.id}, ${query.status}, ${count} students.`);
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="students-${query.status}-${hostelToday()}.csv"`,
      // Phone numbers of every student: no browser or proxy may keep a copy.
      "Cache-Control": "no-store",
    });
    res.send(csv);
  });

  return router;
}
