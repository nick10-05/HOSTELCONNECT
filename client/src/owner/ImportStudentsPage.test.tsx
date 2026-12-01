import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { jsonResponse, mockFetch } from "../test/fetch";
import { ImportStudentsPage } from "./ImportStudentsPage";

const summary = { students: 2, newBuildings: 1, newRooms: 1, newBeds: 2 };
const logins = [
  { name: "Asha Rao", email: "asha@example.com", place: "Main · Room 1 · Bed A", temporaryPassword: "ABCD234567" },
  { name: "Ravi Kumar", email: "ravi@example.com", place: "Main · Room 1 · Bed B", temporaryPassword: "WXYZ765432" },
];
const refusal = (problems: { row: number | null; message: string }[]) =>
  jsonResponse(422, {
    error: { code: "import_refused", message: `${problems.length} problem(s) in the file. Nothing was imported.` },
    problems,
  });

// A fake server answering the check and the import; records which file each received.
function fakeServer(answers: { check?: () => Response; import?: () => Response }) {
  const calls: { url: string; file: unknown }[] = [];
  mockFetch(async (url, init) => {
    calls.push({ url, file: (init?.body as FormData | undefined)?.get("file") });
    if (url === "/api/students/import/check") return (answers.check ?? (() => jsonResponse(200, { summary })))();
    if (url === "/api/students/import") return (answers.import ?? (() => jsonResponse(201, { students: logins })))();
    return jsonResponse(404, { error: { code: "not_found", message: "No such endpoint" } });
  });
  return calls;
}

function renderPage() {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <ImportStudentsPage />
    </MemoryRouter>,
  );
  return user;
}

const csvFile = (name = "students.csv") => new File(["name,email\n"], name, { type: "text/csv" });
const chooseFile = (user: ReturnType<typeof userEvent.setup>, file = csvFile()) =>
  user.upload(screen.getByLabelText("Spreadsheet saved as CSV"), file);

describe("ImportStudentsPage", () => {
  it("offers the template, and checks only once a file is chosen", async () => {
    fakeServer({});
    const user = renderPage();
    expect(screen.getByRole("link", { name: "Download the template" })).toHaveAttribute(
      "href",
      "/student-import-template.csv",
    );
    expect(screen.getByRole("button", { name: "Check file" })).toBeDisabled();
    await chooseFile(user);
    expect(screen.getByRole("button", { name: "Check file" })).toBeEnabled();
  });

  it("checks the file and says what the import would create", async () => {
    const calls = fakeServer({});
    const user = renderPage();
    const file = csvFile();
    await chooseFile(user, file);
    await user.click(screen.getByRole("button", { name: "Check file" }));

    expect(await screen.findByText("2 students ready to import · creates 1 building, 1 room and 2 beds.")).toBeInTheDocument();
    expect(calls).toEqual([{ url: "/api/students/import/check", file }]);
    expect(screen.getByRole("button", { name: "Import 2 students" })).toBeEnabled();
  });

  it("lists the file's problems by row, and offers no import", async () => {
    fakeServer({
      check: () =>
        refusal([
          { row: null, message: "Missing column: bed" },
          { row: 12, message: "phone must be a 10-digit Indian mobile number" },
        ]),
    });
    const user = renderPage();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Check file" }));

    const box = await screen.findByRole("alert");
    expect(box).toHaveTextContent("2 problems found. Nothing was saved.");
    expect(within(box).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Missing column: bed",
      "Row 12: phone must be a 10-digit Indian mobile number",
    ]);
    expect(screen.queryByRole("button", { name: /^Import/ })).not.toBeInTheDocument();
  });

  it("starts over when another file is chosen", async () => {
    fakeServer({});
    const user = renderPage();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Check file" }));
    await screen.findByRole("button", { name: "Import 2 students" });

    await chooseFile(user, csvFile("fixed.csv"));
    expect(screen.queryByRole("button", { name: "Import 2 students" })).not.toBeInTheDocument();
  });

  it("shows any other error, and keeps the file to try again", async () => {
    fakeServer({ check: () => jsonResponse(429, { error: { code: "too_many_requests", message: "Too many tries from here." } }) });
    const user = renderPage();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Check file" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many tries from here.");
    expect(screen.getByRole("button", { name: "Check file" })).toBeEnabled();
  });

  it("imports, then shows each login once with a way to print them", async () => {
    const calls = fakeServer({});
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const user = renderPage();
    const file = csvFile();
    await chooseFile(user, file);
    await user.click(screen.getByRole("button", { name: "Check file" }));
    await user.click(await screen.findByRole("button", { name: "Import 2 students" }));

    expect(await screen.findByRole("heading", { name: "Students imported" })).toBeInTheDocument();
    expect(calls[1]).toEqual({ url: "/api/students/import", file });
    expect(screen.getByText(/shown only now and cannot be seen again/)).toBeInTheDocument();
    const table = within(screen.getByRole("region", { name: "Logins" }));
    expect(table.getAllByRole("row").slice(1).map((r) => r.textContent)).toEqual([
      "Asha RaoMain · Room 1 · Bed Aasha@example.comABCD234567",
      "Ravi KumarMain · Room 1 · Bed Bravi@example.comWXYZ765432",
    ]);

    await user.click(screen.getByRole("button", { name: "Print logins" }));
    expect(print).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "Done" })).toHaveAttribute("href", "/students");
  });

  it("shows the problems when the import itself is refused, and imports nothing", async () => {
    fakeServer({ import: () => refusal([{ row: 3, message: "email already belongs to an account" }]) });
    const user = renderPage();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Check file" }));
    await user.click(await screen.findByRole("button", { name: "Import 2 students" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Row 3: email already belongs to an account");
    expect(screen.queryByRole("heading", { name: "Students imported" })).not.toBeInTheDocument();
  });
});
