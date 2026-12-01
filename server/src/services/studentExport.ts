import type { Queryable } from "../db";
import { COLUMNS, EXPORT_ONLY_COLUMNS, OPTIONAL_COLUMNS } from "./studentImport";

// The owner's "Download students" (GET /api/students/export): the hostel's students as a
// spreadsheet (CSV) in the import template's columns, so one format serves both ways and a
// downloaded file, trimmed to new students, uploads as it is (tests/studentExport.test.ts
// reads every download back through the import).

// Every column, in order: the template's, then the two optional ones, then status and left_on.
export const EXPORT_COLUMNS = [...COLUMNS, ...OPTIONAL_COLUMNS, ...EXPORT_ONLY_COLUMNS] as const;
type ExportColumn = (typeof EXPORT_COLUMNS)[number];

export type ExportFilter = "active" | "former" | "all";

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// One field of the file. The formula guard comes first, so quoting can never undo it: a
// field Excel or Sheets would run as a formula (=, +, -, @, tab, carriage return) gets a '
// in front and shows as text (CSV injection). Then a field holding a comma, a quote, a line
// break or a space at either end is quoted, with each quote inside doubled.
function cell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

type ExportRow = Record<ExportColumn, string | number | null>;

// The hostel's students as CSV, for the owner. `db` is already inside the owner's hostel
// (withHostel): row-level security shows this hostel's students only. Active, former or
// all students, sorted by name, then email. Each student's place is their current stay,
// or for a former student their last one; left_on is the day that last stay ended.
// Starts with a byte-order mark so Excel reads names in Hindi or Telugu correctly.
export async function exportStudentsCsv(db: Queryable, filter: ExportFilter): Promise<{ csv: string; count: number }> {
  const { rows } = await db.query<ExportRow & { veg_days: number[] }>(
    `SELECT u.name, u.email, u.phone, u.parent_phone, u.category, u.college_name, u.branch,
            u.academic_year, u.company, u.designation,
            to_char(u.joining_date, 'YYYY-MM-DD') AS joining_date,
            u.food_preference AS food, u.veg_days, u.monthly_fee,
            b.name AS building, f.number AS floor, r.room_number AS room, bd.bed_number AS bed,
            CASE WHEN u.under_18 THEN 'yes' ELSE 'no' END AS under_18,
            CASE WHEN u.guardian_consent_at IS NOT NULL THEN 'yes' ELSE 'no' END AS guardian_consent,
            CASE WHEN u.is_active THEN 'active' ELSE 'former' END AS status,
            CASE WHEN u.is_active THEN NULL ELSE to_char(s.ended_on, 'YYYY-MM-DD') END AS left_on
       FROM users u
       LEFT JOIN LATERAL (
         SELECT st.building_id, st.room_id, st.bed_id, st.ended_on FROM stays st
          WHERE st.student_id = u.id
          ORDER BY st.ended_on IS NULL DESC, st.started_on DESC, st.id DESC
          LIMIT 1
       ) s ON true
       LEFT JOIN buildings b ON b.id = s.building_id
       LEFT JOIN rooms r ON r.id = s.room_id
       LEFT JOIN floors f ON f.id = r.floor_id
       LEFT JOIN beds bd ON bd.id = s.bed_id
      WHERE u.role = 'student' AND ($1::boolean IS NULL OR u.is_active = $1)
      ORDER BY lower(u.name), lower(u.email), u.id`,
    [filter === "all" ? null : filter === "active"],
  );

  const lines = [EXPORT_COLUMNS.join(",")];
  for (const row of rows) {
    const vegDays = [...row.veg_days].sort((a, b) => a - b).map((d) => DAY_NAMES[d - 1]).join(";");
    lines.push(EXPORT_COLUMNS.map((c) => cell(c === "veg_days" ? vegDays : row[c])).join(","));
  }
  return { csv: `﻿${lines.join("\r\n")}\r\n`, count: rows.length };
}
