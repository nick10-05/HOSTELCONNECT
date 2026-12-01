import { randomUUID } from "node:crypto";
import { Client } from "pg";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { withHostel } from "../src/db";
import { signSession } from "../src/lib/token";
import { SESSION_COOKIE } from "../src/middleware/auth";
import { IMPORT_MAX_BYTES } from "../src/routes/studentImport";
import { insertOwner, insertStudent, testPool } from "./helpers/db";
import { toTestDatabaseUrl } from "./helpers/testDatabase";

// The owner's spreadsheet import and export through the routes (routes/studentImport.ts).
// Each test makes its own hostel; the rules themselves are in checkImport.test.ts,
// importStudents.test.ts and studentExport.test.ts.
const SECRET = "test-secret-that-is-at-least-32-characters";
const db = testPool();
const app = createApp({ db, jwtSecret: SECRET });
afterAll(() => db.end());

async function asAdmin<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  const admin = new Client({ connectionString: toTestDatabaseUrl(process.env.MIGRATION_DATABASE_URL!) });
  await admin.connect();
  try {
    return (await admin.query<T>(sql, params)).rows;
  } finally {
    await admin.end();
  }
}

const cookieOf = (userId: number, role: "owner" | "student") => `${SESSION_COOKIE}=${signSession({ userId, role }, SECRET)}`;

async function newHostel() {
  const [{ id }] = await asAdmin<{ id: number }>(
    "INSERT INTO hostels (name, student_limit, building_limit) VALUES ($1, 50, 5) RETURNING id::int",
    [`Routes ${randomUUID().slice(0, 8)}`],
  );
  const { owner, student } = await withHostel(db, id, async (tx) => ({
    owner: await insertOwner(tx),
    student: await insertStudent(tx),
  }));
  return { id, owner: cookieOf(owner, "owner"), student: cookieOf(student, "student") };
}

const HEADER =
  "name,email,phone,parent_phone,category,college_name,branch,academic_year,company,designation," +
  "joining_date,food,veg_days,monthly_fee,building,floor,room,bed";
const COLUMNS = HEADER.split(",");
function line(fields: Record<string, string> = {}): string {
  const base: Record<string, string> = {
    name: "Upload Person",
    email: `upload-${randomUUID()}@example.com`,
    phone: "9000010001",
    parent_phone: "9000020001",
    category: "other",
    joining_date: "14-01-2025",
    food: "veg",
    building: "Main",
    room: "1",
  };
  return COLUMNS.map((c) => fields[c] ?? base[c] ?? "").join(",");
}
const csv = (...lines: string[]) => [HEADER, ...lines].join("\r\n");
const emailOf = (l: string) => l.split(",")[1];

const upload = (path: string, cookie: string, body: Buffer | string) =>
  request(app).post(path).set("Cookie", cookie).attach("file", Buffer.from(body), "students.csv");
const accountsIn = async (hostel: number, emails: string[]) =>
  (await asAdmin("SELECT 1 FROM users WHERE hostel_id = $1 AND email = ANY($2)", [hostel, emails])).length;

describe("POST /api/students/import/check", { timeout: 30_000 }, () => {
  it("says what the file would create, and saves nothing", async () => {
    const h = await newHostel();
    const lines = [line({ bed: "A" }), line({ bed: "B" })];
    const res = await upload("/api/students/import/check", h.owner, csv(...lines));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ summary: { students: 2, newBuildings: 1, newRooms: 1, newBeds: 2 } });
    expect(await accountsIn(h.id, lines.map(emailOf))).toBe(0);
  });

  it("lists the problems by row, without repeating what was typed", async () => {
    const h = await newHostel();
    const res = await upload("/api/students/import/check", h.owner, csv(line(), line({ phone: "12345" })));
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      error: { code: "import_refused", message: "1 problem(s) in the file. Nothing was imported." },
      problems: [{ row: 3, message: "phone must be a 10-digit Indian mobile number" }],
    });
    expect(JSON.stringify(res.body)).not.toContain("12345");
  });

  it("refuses with the database's problems too: an email that already has an account", async () => {
    const h = await newHostel();
    const first = line();
    expect((await upload("/api/students/import", h.owner, csv(first))).status).toBe(201);
    const res = await upload("/api/students/import/check", h.owner, csv(line(), first));
    expect(res.status).toBe(422);
    expect(res.body.problems).toEqual([{ row: 3, message: "email already belongs to an account" }]);
  });

  it("tells the owner how to save an Excel file, or a file that is not UTF-8, as CSV UTF-8", async () => {
    const h = await newHostel();
    const excel = await upload("/api/students/import/check", h.owner, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]));
    expect(excel.status).toBe(422);
    expect(excel.body.problems[0].message).toMatch(/Excel file.*CSV UTF-8/);

    // "Andrés" in Windows-1252, as Excel's plain "CSV" writes it.
    const latin = Buffer.concat([Buffer.from(`${HEADER}\r\nAndr`), Buffer.from([0xe9]), Buffer.from("s")]);
    const old = await upload("/api/students/import/check", h.owner, latin);
    expect(old.status).toBe(422);
    expect(old.body.problems[0].message).toMatch(/not saved as UTF-8/);
  });

  it("refuses a file that is not CSV, without quoting it", async () => {
    const h = await newHostel();
    const res = await upload("/api/students/import/check", h.owner, `${HEADER}\r\n"9000010001,unclosed`);
    expect(res.status).toBe(422);
    expect(res.body.problems).toEqual([{ row: null, message: expect.stringMatching(/could not be read as CSV/) }]);
    expect(JSON.stringify(res.body)).not.toContain("9000010001");
  });

  it("needs a file, of at most 512 KB", async () => {
    const h = await newHostel();
    const none = await request(app).post("/api/students/import/check").set("Cookie", h.owner);
    expect(none.status).toBe(400);
    const big = await upload("/api/students/import/check", h.owner, "x".repeat(IMPORT_MAX_BYTES + 1));
    expect(big.status).toBe(413);
    expect(big.body.error).toEqual({ code: "file_too_large", message: "The file can be at most 512 KB." });
  });

  it("is for the owner only", async () => {
    const h = await newHostel();
    expect((await upload("/api/students/import/check", h.student, csv(line()))).status).toBe(403);
    expect((await request(app).post("/api/students/import/check").attach("file", Buffer.from(csv(line())), "s.csv")).status).toBe(401);
  });
});

describe("POST /api/students/import", { timeout: 30_000 }, () => {
  it("imports the file into the owner's hostel and answers the logins once", async () => {
    const h = await newHostel();
    const lines = [line({ name: "First Upload", bed: "A" }), line({ name: "Second Upload" })];
    const res = await upload("/api/students/import", h.owner, csv(...lines));
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.students).toEqual([
      { name: "First Upload", email: emailOf(lines[0]), place: "Main · Room 1 · Bed A", temporaryPassword: expect.any(String) },
      { name: "Second Upload", email: emailOf(lines[1]), place: "Main · Room 1", temporaryPassword: expect.any(String) },
    ]);
    expect(await accountsIn(h.id, lines.map(emailOf))).toBe(2);
  });

  it("imports nothing when any row has a problem", async () => {
    const h = await newHostel();
    const lines = [line(), line({ joining_date: "31-02-2025" })];
    const res = await upload("/api/students/import", h.owner, csv(...lines));
    expect(res.status).toBe(422);
    expect(res.body.problems).toEqual([{ row: 3, message: "joining_date must be a real date such as 14-01-2025" }]);
    expect(await accountsIn(h.id, lines.map(emailOf))).toBe(0);
  });

  it("is for the owner only", async () => {
    const h = await newHostel();
    const lines = [line()];
    expect((await upload("/api/students/import", h.student, csv(...lines))).status).toBe(403);
    expect(await accountsIn(h.id, lines.map(emailOf))).toBe(0);
  });

  it("allows 10 imports from one address in 15 minutes", async () => {
    const own = createApp({ db, jwtSecret: SECRET });
    const h = await newHostel();
    for (let i = 0; i < 10; i++) {
      expect((await request(own).post("/api/students/import").set("Cookie", h.owner)).status).toBe(400);
    }
    const res = await request(own).post("/api/students/import").set("Cookie", h.owner);
    expect(res.status).toBe(429);
  });
});

describe("GET /api/students/export", { timeout: 30_000 }, () => {
  it("downloads the owner's students as a CSV file nobody may keep a copy of", async () => {
    const h = await newHostel();
    const lines = [line({ name: "Exported Person" })];
    expect((await upload("/api/students/import", h.owner, csv(...lines))).status).toBe(201);

    const res = await request(app).get("/api/students/export?status=active").set("Cookie", h.owner);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="students-active-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text).toContain(emailOf(lines[0]));
    expect(res.text).toContain("Exported Person");
  });

  it("downloads active students unless asked otherwise, and refuses an unknown choice", async () => {
    const h = await newHostel();
    const res = await request(app).get("/api/students/export").set("Cookie", h.owner);
    expect(res.headers["content-disposition"]).toContain("students-active-");
    expect((await request(app).get("/api/students/export?status=everyone").set("Cookie", h.owner)).status).toBe(400);
  });

  it("is for the owner only", async () => {
    const h = await newHostel();
    expect((await request(app).get("/api/students/export").set("Cookie", h.student)).status).toBe(403);
    expect((await request(app).get("/api/students/export")).status).toBe(401);
  });
});
