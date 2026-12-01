import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { withHostel } from "../src/db";
import {
  ImportRefused,
  checkImport,
  importStudents,
  readStudentsCsv,
  type ImportRow,
} from "../src/services/studentImport";
import { insertOwner, insertStay, insertStudent, testPool } from "./helpers/db";
import { toTestDatabaseUrl } from "./helpers/testDatabase";

// checkImport (spreadsheet import): the owner's preview. Every check importStudents makes,
// the same answers, a count of what would be created, and nothing saved.

// Counts the temporary passwords hashed: the preview must hash none.
const hashed = vi.hoisted(() => ({ count: 0 }));
vi.mock("../src/lib/password", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/password")>();
  return {
    ...real,
    hashTemporaryPassword: (p: string) => {
      hashed.count++;
      return real.hashTemporaryPassword(p);
    },
  };
});
beforeEach(() => {
  hashed.count = 0;
});

const db = testPool();
afterAll(() => db.end());

const SAMPLE = readFileSync(path.join(__dirname, "fixtures", "students-sample.csv"), "utf8");
const HEADER =
  "name,email,phone,parent_phone,category,college_name,branch,academic_year,company,designation," +
  "joining_date,food,veg_days,monthly_fee,building,floor,room,bed";
const COLUMNS = HEADER.split(",");
function line(fields: Record<string, string> = {}): string {
  const base: Record<string, string> = {
    name: "Row Person",
    email: `check-${randomUUID()}@example.com`,
    phone: "9000010001",
    parent_phone: "9000020001",
    category: "other",
    joining_date: "14-01-2025",
    food: "veg",
    building: "Main",
  };
  return COLUMNS.map((c) => fields[c] ?? base[c] ?? "").join(",");
}
const csv = (...lines: string[]) => [HEADER, ...lines].join("\n");
function rowsOf(text: string): ImportRow[] {
  const { rows, problems } = readStudentsCsv(text);
  expect(problems).toEqual([]);
  return rows;
}
const tag = () => randomUUID().slice(0, 8);

async function asAdmin<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  const admin = new Client({ connectionString: toTestDatabaseUrl(process.env.MIGRATION_DATABASE_URL!) });
  await admin.connect();
  try {
    return (await admin.query<T>(sql, params)).rows;
  } finally {
    await admin.end();
  }
}
async function hostelWith(limits: { students: number; buildings: number }) {
  const [{ id }] = await asAdmin<{ id: number }>(
    "INSERT INTO hostels (name, student_limit, building_limit) VALUES ($1, $2, $3) RETURNING id::int",
    [`Check ${tag()}`, limits.students, limits.buildings],
  );
  const owner = await withHostel(db, id, (tx) => insertOwner(tx));
  return { id, owner };
}

const accounts = async (rows: ImportRow[]) =>
  (await asAdmin("SELECT 1 FROM users WHERE email = ANY($1)", [rows.map((r) => r.details.email)])).length;
const buildingsNamed = async (names: string[]) =>
  (await asAdmin("SELECT 1 FROM buildings WHERE name = ANY($1)", [names])).length;

// Both refusals, side by side: they must be the same.
async function refusals(owner: number, rows: ImportRow[], hostelId: number) {
  const check = await checkImport(db, owner, rows, { hostelId }).catch((e: unknown) => e);
  const real = await importStudents(db, owner, rows, { hostelId }).catch((e: unknown) => e);
  return { check, real };
}

describe("checkImport", { timeout: 60_000 }, () => {
  it("counts what the sample file would create, and saves nothing", async () => {
    const owner = await insertOwner(db);
    const t = tag();
    const rows = rowsOf(
      SAMPLE.replaceAll("Sample Block", `Sample ${t} Block`).replaceAll("@example.com", `.${t}@example.com`),
    );

    // Blocks A and B; rooms 101, 102, 201, G1, G2, 105; beds 101A, 101B, 102A, G1A, G1B, 105A.
    expect(await checkImport(db, owner, rows, { hostelId: 1 })).toEqual({
      students: 10,
      newBuildings: 2,
      newRooms: 6,
      newBeds: 6,
    });
    expect(await accounts(rows)).toBe(0);
    expect(await buildingsNamed([`Sample ${t} Block A`, `Sample ${t} Block B`])).toBe(0);
    expect(hashed.count).toBe(0);
  });

  it("counts a building, room or bed that already exists as nothing new", async () => {
    const owner = await insertOwner(db);
    const name = `Old ${tag()}`;
    const { rows: b } = await db.query("INSERT INTO buildings (name) VALUES ($1) RETURNING id", [name]);
    const { rows: r } = await db.query("INSERT INTO rooms (building_id, room_number) VALUES ($1, '7') RETURNING id", [
      b[0].id,
    ]);
    await db.query("INSERT INTO beds (room_id, bed_number) VALUES ($1, 'A')", [r[0].id]);

    const rows = rowsOf(
      csv(
        line({ building: name.toUpperCase(), room: "7", bed: "A" }), // all three exist
        line({ building: name, room: "7", bed: "B" }), // a new bed
        line({ building: name, room: "8" }), // a new room
      ),
    );
    expect(await checkImport(db, owner, rows, { hostelId: 1 })).toEqual({
      students: 3,
      newBuildings: 0,
      newRooms: 1,
      newBeds: 1,
    });
  });

  it("gives the same problems as the import: an email taken, beds in use or retired, a room on another floor", async () => {
    const owner = await insertOwner(db);
    const name = `B ${tag()}`;
    const taken = `taken-${randomUUID()}@example.com`;
    await db.query("INSERT INTO users (role, name, email, password_hash) VALUES ('owner', 'X', $1, 'x')", [taken]);
    const { rows: b } = await db.query("INSERT INTO buildings (name) VALUES ($1) RETURNING id", [name]);
    const { rows: f } = await db.query("INSERT INTO floors (building_id, number) VALUES ($1, 1) RETURNING id", [b[0].id]);
    const { rows: r } = await db.query(
      "INSERT INTO rooms (building_id, floor_id, room_number) VALUES ($1, $2, '101') RETURNING id",
      [b[0].id, f[0].id],
    );
    const { rows: beds } = await db.query(
      "INSERT INTO beds (room_id, bed_number, is_active) VALUES ($1, 'A', true), ($1, 'B', false) RETURNING id",
      [r[0].id],
    );
    await insertStay(db, { building: b[0].id, room: r[0].id, bed: beds[0].id });

    const rows = rowsOf(
      csv(
        line({ building: name, email: taken }),
        line({ building: name, room: "101", bed: "A" }),
        line({ building: name, room: "101", bed: "B" }),
        line({ building: name, floor: "2", room: "101" }),
        line({ building: name, floor: "1", room: "101" }), // fine
      ),
    );
    const { check, real } = await refusals(owner, rows, 1);
    expect(check).toBeInstanceOf(ImportRefused);
    expect((check as ImportRefused).problems.map((p) => `Row ${p.row}: ${p.message}`)).toEqual([
      "Row 2: email already belongs to an account",
      "Row 3: bed already has a student",
      "Row 4: bed is retired",
      "Row 5: room 101 is on floor 1, not floor 2",
    ]);
    expect((check as ImportRefused).problems).toEqual((real as ImportRefused).problems);
    expect(await accounts(rows.slice(1))).toBe(0); // row 2's email is the account made above
  });

  it("gives the same answer as the import for a hostel's student limit", async () => {
    const h = await hostelWith({ students: 2, buildings: 5 });
    await withHostel(db, h.id, (tx) => insertStudent(tx));
    const rows = rowsOf(csv(line(), line()));
    const { check, real } = await refusals(h.owner, rows, h.id);
    expect(check).toBeInstanceOf(ImportRefused);
    expect((check as ImportRefused).problems).toEqual([
      { row: null, message: "The hostel has 1 current student and a limit of 2: the file's 2 students would pass it." },
    ]);
    expect((check as ImportRefused).problems).toEqual((real as ImportRefused).problems);
  });

  it("gives the same answer as the import for a hostel's building limit", async () => {
    const h = await hostelWith({ students: 10, buildings: 2 });
    await withHostel(db, h.id, (tx) => tx.query("INSERT INTO buildings (name) VALUES ('Main')"));
    const rows = rowsOf(csv(line({ building: "MAIN" }), line({ building: "East" }), line({ building: "West" })));
    const { check, real } = await refusals(h.owner, rows, h.id);
    expect(check).toBeInstanceOf(ImportRefused);
    expect((check as ImportRefused).problems).toEqual([
      { row: null, message: "The file adds 2 new buildings; the hostel has 1 of its limit of 2 buildings." },
    ]);
    expect((check as ImportRefused).problems).toEqual((real as ImportRefused).problems);
  });

  it("refuses an owner of another hostel, as the import does", async () => {
    const h = await hostelWith({ students: 10, buildings: 2 });
    const hostelOneOwner = await insertOwner(db);
    const rows = rowsOf(csv(line()));
    await expect(checkImport(db, hostelOneOwner, rows, { hostelId: h.id })).rejects.toThrow(
      `Account ${hostelOneOwner} is not an owner of hostel ${h.id}.`,
    );
  });

  it("leaves nothing behind: the same file checks the same twice, then imports", async () => {
    const h = await hostelWith({ students: 10, buildings: 2 });
    const rows = rowsOf(csv(line({ building: "North", room: "1", bed: "A" }), line({ building: "North", room: "1", bed: "B" })));
    const expected = { students: 2, newBuildings: 1, newRooms: 1, newBeds: 2 };

    expect(await checkImport(db, h.owner, rows, { hostelId: h.id })).toEqual(expected);
    expect(await checkImport(db, h.owner, rows, { hostelId: h.id })).toEqual(expected);
    expect(await importStudents(db, h.owner, rows, { hostelId: h.id })).toHaveLength(2);
    expect(await accounts(rows)).toBe(2);
  });
});
