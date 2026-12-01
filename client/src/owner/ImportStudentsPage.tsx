import { useState, type ChangeEvent } from "react";
import { Link } from "react-router";
import { ApiError } from "../api/client";
import {
  checkImportFile,
  importProblems,
  importStudentsFile,
  TEMPLATE_URL,
  type ImportedLogin,
  type ImportProblem,
  type ImportSummary,
} from "../api/studentImport";
import { signInPath } from "../api/hostels";
import { useHostel } from "../auth/hostel";
import { Alert, buttonClass, Card } from "../ui";
import { DownloadIcon, UploadIcon } from "../ui/icons";
import { backLinkClass, PageHeader } from "../ui/ListParts";
import { inputClass } from "./styles";

// The owner's spreadsheet import: download the template, fill it in, upload it, read the
// check, import, then print the logins. The check saves nothing; the import is all or
// nothing (server/src/services/studentImport.ts). The logins live only in this page's
// memory, like a single admission's temporary password.

const errorText = (err: unknown) =>
  err instanceof ApiError ? err.message : "Something went wrong. Please try again.";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// "creates 1 building, 12 rooms and 30 beds", or "" when it creates nothing.
function createsText(s: ImportSummary): string {
  const parts = [
    s.newBuildings && plural(s.newBuildings, "building"),
    s.newRooms && plural(s.newRooms, "room"),
    s.newBeds && plural(s.newBeds, "bed"),
  ].filter(Boolean) as string[];
  if (!parts.length) return "";
  const last = parts.pop()!;
  return ` · creates ${parts.length ? `${parts.join(", ")} and ${last}` : last}`;
}

// What the columns take, for the owner filling in the template.
const COLUMN_HELP: [string, string][] = [
  ["name, email", "Required. Each email can be used once."],
  ["phone, parent_phone", "Required. 10-digit mobile numbers; +91 and spaces are fine."],
  ["category", "college, working or other."],
  ["college_name, branch, academic_year", "Required for college students (year 1 to 6)."],
  ["company, designation", "Company is required for working people."],
  ["joining_date", "Like 14-01-2025 or 14/01/2025."],
  ["food", "veg or non_veg."],
  ["veg_days", "Optional, for non-veg students: days they eat veg, like Tue;Sat."],
  ["monthly_fee", "Optional, in rupees."],
  ["building, floor, room, bed", "Building is required. Floor 0 is the ground floor. New ones are created."],
  ["under_18, guardian_consent", "yes for a student under 18, and yes to confirm a parent's consent."],
];

type Stage =
  | { name: "choose" }
  | { name: "checking" }
  | { name: "problems"; problems: ImportProblem[] }
  | { name: "ready"; summary: ImportSummary }
  | { name: "importing"; summary: ImportSummary }
  | { name: "done"; logins: ImportedLogin[] };

export function ImportStudentsPage() {
  const hostel = useHostel();
  const [file, setFile] = useState<File | null>(null);
  const [stage, setStage] = useState<Stage>({ name: "choose" });
  const [error, setError] = useState<string | null>(null);

  // A new file starts over: its check is the one that counts.
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    setFile(event.target.files?.[0] ?? null);
    setStage({ name: "choose" });
    setError(null);
  };

  // Shows a refusal's problems, or any other error above the form.
  const refused = (err: unknown, back: Stage) => {
    const problems = importProblems(err);
    if (problems) setStage({ name: "problems", problems });
    else {
      setError(errorText(err));
      setStage(back);
    }
  };

  const check = async () => {
    if (!file) return;
    setError(null);
    setStage({ name: "checking" });
    try {
      setStage({ name: "ready", summary: await checkImportFile(file) });
    } catch (err) {
      refused(err, { name: "choose" });
    }
  };

  const runImport = async () => {
    if (!file || stage.name !== "ready") return;
    setError(null);
    setStage({ name: "importing", summary: stage.summary });
    try {
      setStage({ name: "done", logins: await importStudentsFile(file) });
    } catch (err) {
      refused(err, { name: "ready", summary: stage.summary });
    }
  };

  if (stage.name === "done") {
    return <Logins logins={stage.logins} signIn={hostel?.slug ? `${window.location.host}${signInPath(hostel.slug)}` : null} />;
  }

  const busy = stage.name === "checking" || stage.name === "importing";
  return (
    <div className="space-y-6">
      <Link to="/students" className={backLinkClass}>
        ← Students
      </Link>
      <PageHeader title="Import students" subtitle="Add many students at once from a spreadsheet." />

      <Card title="1. Fill in the template">
        <p className="text-sm text-muted">
          Open it in Excel, Google Sheets or WPS. Keep the first row as it is and add one row per student.
        </p>
        <a href={TEMPLATE_URL} download className={buttonClass("secondary")}>
          <DownloadIcon size={18} />
          Download the template
        </a>
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-ink">What goes in each column</summary>
          <dl className="mt-2 space-y-1.5">
            {COLUMN_HELP.map(([columns, help]) => (
              <div key={columns}>
                <dt className="inline font-mono text-xs font-semibold text-ink">{columns}</dt>
                <dd className="inline text-muted"> — {help}</dd>
              </div>
            ))}
          </dl>
        </details>
        <p className="text-sm text-muted">
          Then save it as <strong className="text-ink">CSV UTF-8</strong>: in Excel, File → Save As → CSV UTF-8; in
          Google Sheets, File → Download → Comma-separated values.
        </p>
      </Card>

      <Card title="2. Upload and check">
        <label htmlFor="import-file" className="block text-sm font-medium text-muted">
          Spreadsheet saved as CSV
        </label>
        <input id="import-file" type="file" accept=".csv,text/csv" onChange={choose} className={inputClass} />
        <button type="button" onClick={check} disabled={!file || busy} className={buttonClass("strong")}>
          <UploadIcon size={18} />
          {stage.name === "checking" ? "Checking…" : "Check file"}
        </button>
        <p className="text-xs text-faint">Checking saves nothing.</p>
        {error && <Alert>{error}</Alert>}
        {stage.name === "problems" && <Problems problems={stage.problems} />}
      </Card>

      {(stage.name === "ready" || stage.name === "importing") && (
        <Card title="3. Import">
          <Alert tone="success">
            {plural(stage.summary.students, "student")} ready to import{createsText(stage.summary)}.
          </Alert>
          <p className="text-sm text-muted">
            Each student gets a temporary password, shown on the next screen only once. Have a printer ready.
            A few hundred students can take up to a minute; keep this page open.
          </p>
          <button type="button" onClick={runImport} disabled={busy} className={buttonClass("primary")}>
            {stage.name === "importing" ? "Importing…" : `Import ${plural(stage.summary.students, "student")}`}
          </button>
        </Card>
      )}
    </div>
  );
}

function Problems({ problems }: { problems: ImportProblem[] }) {
  return (
    <div role="alert" className="hc-pill-red space-y-2 rounded-2xl px-3.5 py-3 text-sm">
      <p className="font-semibold">
        {plural(problems.length, "problem")} found. Nothing was saved. Fix these rows in your spreadsheet, save it
        again and upload it.
      </p>
      <ul className="max-h-80 list-disc space-y-0.5 overflow-y-auto pl-5">
        {problems.map((p, i) => (
          <li key={i}>{p.row === null ? p.message : `Row ${p.row}: ${p.message}`}</li>
        ))}
      </ul>
    </div>
  );
}

// The logins, once. Print shows only this list (index.css, .hc-print-area).
function Logins({ logins, signIn }: { logins: ImportedLogin[]; signIn: string | null }) {
  return (
    <div className="space-y-6">
      <PageHeader title="Students imported" subtitle={`${plural(logins.length, "student")} added.`} />
      <p className="hc-pill-amber rounded-2xl px-3.5 py-3 text-sm font-medium">
        These temporary passwords are shown only now and cannot be seen again. Print this page, give each student
        their password in person, then shred the paper. Each student chooses their own password when they first log
        in.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => window.print()} className={buttonClass("primary")}>
          Print logins
        </button>
        <Link to="/students" className={buttonClass("secondary")}>
          Done
        </Link>
      </div>

      <section className="hc-print-area space-y-3" aria-label="Logins">
        {signIn && (
          <p className="text-sm text-muted">
            Students sign in at <span className="font-mono font-semibold break-all text-ink">{signIn}</span>
          </p>
        )}
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="bg-soft text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">Name</th>
                <th className="px-3 py-2 font-semibold">Place</th>
                <th className="px-3 py-2 font-semibold">Email</th>
                <th className="px-3 py-2 font-semibold">Temporary password</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {logins.map((l) => (
                <tr key={l.email}>
                  <td className="px-3 py-2 text-ink">{l.name}</td>
                  <td className="px-3 py-2 text-muted">{l.place}</td>
                  <td className="px-3 py-2 break-all text-muted">{l.email}</td>
                  <td className="px-3 py-2 font-mono text-base tracking-widest text-ink">{l.temporaryPassword}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
