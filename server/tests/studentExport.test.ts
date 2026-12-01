import { randomUUID } from "node:crypto";
import { parse } from "csv-parse/sync";
import { Client } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { withHostel } from "../src/db";
import { EXPORT_COLUMNS, exportStudentsCsv, type ExportFilter } from "../src/services/studentExport";
import { importStudents, readStudentsCsv, type ImportRow } from "../src/services/studentImport";
import { insertOwner, testPool } from "./helpers/db";
import { toTestDatabaseUrl } from "./helpers/testDatabase";

// exportStudentsCsv (spreadsheet export): the owner's "Download students". Each test makes
// its own hostel and imports its students, so the file holds exactly those students.
const db = testPool();
afterAll(() => db.end());

const HEADER =
  "name,email,phone,parent_phone,category,college_name,branch,academic_year,company,designation," +
  "joining_date,food,veg_days,monthly_fee,building,floor,room,bed,under_18,guardian_consent";
const COLUMNS = HEADER.split(",");
function line(fields: Record<string, string> = {}): string {
  const base: Record<string, string> = {
    name: "Row Person",
    email: `export-${randomUUID()}@example.com`,
    phone: "9000010001",
    parent_phone: "9000020001",
    category: "other",
    joining_date: "14-01-2025",
    food: "veg",
    building: "Main",
  };
  return COLUMNS.map((c) => fields[c] ?? base[c] ?? "").join(",");
}
function rowsOf(text: string): ImportRow[] {
  const { rows, problems } = readStudentsCsv(text);
  expect(problems).toEqual([]);
  return rows;
}

async function asAdmin<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  const admin = new Client({ connectionString: toTestDatabaseUrl(process.env.MIGRATION_DATABASE_URL!) });
  await admin.connect();
  try {
    return (await admin.query<T>(sql, params)).rows;
  } finally {
    await admin.end();
  }
}

// A new hostel holding exactly the students in `lines`.
async function hostelWithStudents(...lines: string[]) {
  const [{ id }] = await asAdmin<{ id: number }>(
    "INSERT INTO hostels (name, student_limit, building_limit) VALUES ($1, 50, 10) RETURNING id::int",
    [`Export ${randomUUID().slice(0, 8)}`],
  );
  const owner = await withHostel(db, id, (tx) => insertOwner(tx));
  const rows = rowsOf([HEADER, ...lines].join("\n"));
  await importStudents(db, owner, rows, { hostelId: id });
  return { id, rows };
}

const download = (hostelId: number, filter: ExportFilter) =>
  withHostel(db, hostelId, (tx) => exportStudentsCsv(tx, filter));
// The file as one object per student, keyed by column.
const records = (csv: string) => parse(csv, { bom: true, columns: true }) as Record<string, string>[];
const byName = (a: ImportRow, b: ImportRow) => a.details.name.localeCompare(b.details.name);

// Three students that use every kind of field, with new emails each time.
const varied = () => [
  line({
    name: "Zoya Varied",
    category: "college",
    college_name: "Sample College",
    branch: "CSE",
    academic_year: "2",
    food: "non_veg",
    veg_days: "Sat;Tue",
    monthly_fee: "6500",
    floor: "1",
    room: "101",
    bed: "A",
  }),
  line({
    name: '"Dsouza, Diya"',
    category: "working",
    company: '"Sample ""Big"" Bank"',
    designation: "Clerk",
    joining_date: "2024-02-29",
  }),
  line({ name: "Aarav Young", under_18: "yes", guardian_consent: "yes", building: "Annex", floor: "0", room: "G1" }),
];

describe("exportStudentsCsv", { timeout: 60_000 }, () => {
  it("starts with Excel's byte-order mark and the columns, with Windows line endings", async () => {
    const h = await hostelWithStudents(line());
    const { csv, count } = await download(h.id, "active");
    expect(count).toBe(1);
    expect(csv.startsWith(`﻿${EXPORT_COLUMNS.join(",")}\r\n`)).toBe(true);
    expect(csv.replace(/\r\n/g, "")).not.toMatch(/\n/);
  });

  it("reads back through the import to the same students, places included", async () => {
    const h = await hostelWithStudents(...varied());
    const { csv, count } = await download(h.id, "active");
    expect(count).toBe(3);

    const back = rowsOf(csv);
    const strip = (r: ImportRow) => ({ details: r.details, place: r.place });
    expect(back.map(strip)).toEqual([...h.rows].sort(byName).map(strip));
  });

  it("writes each field the way the template asks", async () => {
    const h = await hostelWithStudents(...varied());
    const [aarav, diya, zoya] = records((await download(h.id, "active")).csv);

    expect(zoya).toMatchObject({
      joining_date: "2025-01-14",
      food: "non_veg",
      veg_days: "Tue;Sat",
      academic_year: "2",
      monthly_fee: "6500",
      building: "Main",
      floor: "1",
      room: "101",
      bed: "A",
      under_18: "no",
      guardian_consent: "no",
      status: "active",
      left_on: "",
    });
    expect(diya).toMatchObject({
      name: "Dsouza, Diya",
      company: 'Sample "Big" Bank',
      joining_date: "2024-02-29",
      academic_year: "",
      monthly_fee: "",
      floor: "",
      room: "",
      bed: "",
    });
    expect(aarav).toMatchObject({ under_18: "yes", guardian_consent: "yes", floor: "0", room: "G1", bed: "" });
  });

  it("sorts by name, then email", async () => {
    const h = await hostelWithStudents(
      line({ name: "Same Name", email: `b-${randomUUID()}@example.com` }),
      line({ name: "Same Name", email: `a-${randomUUID()}@example.com` }),
      line({ name: "Another Name" }),
    );
    const rows = records((await download(h.id, "all")).csv);
    expect(rows.map((r) => r.name)).toEqual(["Another Name", "Same Name", "Same Name"]);
    expect(rows[1].email.startsWith("a-")).toBe(true);
  });

  it("chooses active, former or all students; a former student keeps their last place and the day they left", async () => {
    const h = await hostelWithStudents(...varied());
    const aarav = h.rows.find((r) => r.details.name === "Aarav Young")!.details.email;
    await asAdmin(
      `UPDATE stays SET ended_on = '2025-06-30'
       WHERE ended_on IS NULL AND student_id = (SELECT id FROM users WHERE email = $1)`,
      [aarav],
    );
    await asAdmin("UPDATE users SET is_active = false WHERE email = $1", [aarav]);

    const active = await download(h.id, "active");
    expect(active.count).toBe(2);
    expect(records(active.csv).map((r) => r.name)).toEqual(["Dsouza, Diya", "Zoya Varied"]);

    const former = await download(h.id, "former");
    expect(former.count).toBe(1);
    expect(records(former.csv)).toEqual([
      expect.objectContaining({
        email: aarav,
        building: "Annex",
        floor: "0",
        room: "G1",
        status: "former",
        left_on: "2025-06-30",
      }),
    ]);

    expect((await download(h.id, "all")).count).toBe(3);
  });

  it("holds only this hostel's students", async () => {
    const h = await hostelWithStudents(line());
    const other = await hostelWithStudents(line(), line());
    const emails = records((await download(h.id, "all")).csv).map((r) => r.email);
    expect(emails).toEqual(h.rows.map((r) => r.details.email));
    for (const r of other.rows) expect(emails).not.toContain(r.details.email);
  });

  it("puts a ' before a field Excel would run as a formula", async () => {
    const h = await hostelWithStudents(
      line({
        name: '"=HYPERLINK(""http://x.test"",""click"")"',
        category: "working",
        company: "+Sample Corp",
        designation: "@lead",
      }),
      line({ name: "-Minus Person", category: "working", company: "Fine Co" }),
    );
    const rows = records((await download(h.id, "active")).csv);
    const byStart = (s: string) => rows.find((r) => r.name.startsWith(s))!;
    expect(byStart("'=")).toMatchObject({
      name: `'=HYPERLINK("http://x.test","click")`,
      company: "'+Sample Corp",
      designation: "'@lead",
    });
    expect(byStart("'-").company).toBe("Fine Co");
  });
});
