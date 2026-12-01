<p align="center">
  <a href="https://hostelconnect-o8e6.onrender.com"><img src="docs/assets/banner.svg" alt="HostelConnect: from a chaotic WhatsApp group to one calm hostel app" width="100%"></a>
</p>

<p align="center">
  <a href="https://github.com/nick10-05/HOSTELCONNECT/actions/workflows/ci.yml"><img src="https://github.com/nick10-05/HOSTELCONNECT/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/status-deployed-34D399" alt="Deployed">
  <img src="https://img.shields.io/badge/tests-160%2B%20files-34D399" alt="160+ test files">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white" alt="Express 5">
  <img src="https://img.shields.io/badge/PostgreSQL-RLS-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL with row-level security">
  <img src="https://img.shields.io/badge/hosting-%E2%82%B90%2Fmonth-EC4899" alt="Runs at ₹0 a month">
</p>

<p align="center">
  <b><a href="https://hostelconnect-o8e6.onrender.com">Live app</a></b> ·
  <a href="docs/decisions.md">Design decisions</a> ·
  <a href="docs/RECOVERY.md">Recovery runbook</a> ·
  <a href="docs/deploy.md">Deploy guide</a>
</p>

An owner-first management app for one hostel: two buildings, up to 200 students, run at
₹0 a month on free tiers. Accounts are created by the owner; the first visit after a quiet
spell takes about a minute while the free server wakes up.

## ⚡ At a glance

| 🏠 A complete product | 🔐 Locked down | ⚙️ Runs itself | 📱 Feels like an app |
|---|---|---|---|
| Complaints with timelines, notices, fee cycles with UPI QR, return polls, transfers, CSV import, rejoin requests | Row-level security, a database role that can't drop tables, strict CSP, private photos behind 60-second signed links | Hourly idempotent jobs, a daily digest, nightly `age`-encrypted backups and a tested restore drill | Floating tab bar, frosted glass, Aurora and Midnight themes, WCAG AA contrast, 44 px touch targets |

## 🎯 Why it exists

Students used to raise complaints in a WhatsApp group. Everyone posted everything, the
complaints were buried in chatter, the same issue came back every day, and the owner was
pinged all day long until he locked the group. HostelConnect keeps what worked (the owner
can reach everyone) and removes what failed:

| What went wrong in the group | What the app does instead |
|---|---|
| Anyone could post to everyone | Students cannot message anyone. Only the owner publishes notices |
| Complaints were lost in chat | One short form (category, 10–500 characters, one optional photo) and one sorted list for the owner |
| The same complaint kept coming back | At most 3 open complaints per student, 2 new per day, one open per category |
| A flood of photos | One photo per complaint, compressed in the browser, deleted after 48 hours |
| Constant pings to the owner | No notification per complaint: a dashboard, and one digest a day |
| Arguments in replies | No replies. The owner changes the status and may add a one-way note |

## ✨ What it does

**The owner**

- Dashboard: students per building, open complaints, rejoin requests, fees due and
  overdue, the open return poll, storage and bandwidth use.
- Building structure: buildings first; floors, rooms and beds optional, added any time.
- Students: admission with an individual temporary password, directory and search,
  transfers with history, move-out, reactivation, password reset (a new temporary
  password, shown once), editing a student's details and monthly fee (the joining date
  stays as admitted), a spreadsheet import (check first, then all or nothing, with a
  printable sheet of logins) and a spreadsheet download of current or former students.
- Complaints: filters, priority, status changes with a timeline, one-way notes.
- Announcements: publish, edit, pin, mark urgent, delete.
- Return polls after holidays ("Back after Dussehra?"): who has returned, who has not,
  who has not answered. Food counts for the cook, optionally only for those who are back.
- Fees: a cycle per student from their own joining date (joined 31 Jan: due 28 Feb,
  31 Mar, 30 Apr), marked paid by hand, with the owner's UPI ID and QR for students.
- Rejoin requests from former students.

**Students** get a deliberately small, phone-first page: raise a complaint and follow it,
read notices, answer a return poll in one tap, see their fees with the owner's UPI details,
and a notification bell (announcements, polls, complaint updates, fee reminders).

The app never touches money: students pay the owner's UPI directly, and he marks the fee
paid after checking his bank.

**Look and feel.** Built to feel like a phone app: a floating tab bar on phones (a sidebar
from tablet width up), slide-up menus, frosted-glass bars, shimmer placeholders while
loading and small press animations (switched off for people who ask their phone for less
motion). Light mode ("Aurora") uses an orange → pink → violet gradient; dark mode
("Midnight") is near-black with one soft lavender accent. It follows the phone's light or
dark setting, and a switch in the top bar lets each person pick Automatic, Light or Dark
(remembered on that device only). Text meets WCAG AA contrast in both modes and every
button and link is at least 44px tall. The colours live as tokens in
`client/src/index.css`; the shared parts (buttons, cards, lists, filters, sheets, toasts,
icons) are in `client/src/ui/`.

## 📸 Screenshots

All from a local development database with fake students and a demo UPI ID. The owner's
pages are shown in light mode on a laptop, the student's in dark mode on a phone.

**The owner's dashboard:** how full the beds are, what needs attention (high-priority
complaints, overdue fees), quick actions, then students per building and the return poll,
with complaints, rejoin requests, fees and storage use further down, all in one request.

![Owner dashboard in light mode, with the sidebar menu](docs/screenshots/owner-dashboard.png)

**The owner's complaint list:** active first, high priority first, oldest first, with
filters by status, priority, category, building and date.

![Owner complaint list in light mode](docs/screenshots/owner-complaints.png)

**A student's phone:** the home page (a greeting, pinned and urgent notices, then their
complaints) and My fees (what is due now, the next due date, and the owner's UPI ID with a
QR drawn from it), with the tab bar at the bottom.

<p>
  <img src="docs/screenshots/student-home.png" alt="Student home page on a phone in dark mode" width="300">
  <img src="docs/screenshots/student-fees.png" alt="Student fees page on a phone in dark mode" width="300">
</p>

## 🧩 Architecture

```mermaid
flowchart LR
  subgraph Users
    O[Owner's browser]
    S[Students' phones]
  end

  subgraph Render["Render (free web service, Singapore)"]
    APP["One Docker container<br/>Express API + built React app<br/>same origin, cookie sessions"]
  end

  subgraph Supabase["Supabase (free, Singapore)"]
    DB[("Postgres<br/>16 tables, plain SQL migrations")]
    B[["Private bucket<br/>complaint photos, 48 h"]]
  end

  subgraph GitHub["GitHub Actions"]
    CI[CI: tests + build on every push]
    J["Run jobs, hourly:<br/>photos, fee rows, reminders,<br/>digest, pruning"]
    BK["Backup, nightly:<br/>pg_dump, age-encrypted"]
    M[Migrate, by hand]
  end

  O & S -- HTTPS --> APP
  APP -- "hostel_app role<br/>(no DROP or TRUNCATE)" --> DB
  APP -- signed links --> B
  CI -- "deploys main once checks pass" --> APP
  J -- "POST /api/internal/run-jobs<br/>secret header" --> APP
  BK -- read-only dump --> DB
  M -- admin credential --> DB
```

Inside the server every request takes the same path:

```mermaid
flowchart LR
  R[Request] --> MW["Middleware<br/>same-origin check, session,<br/>role, Zod validation"]
  MW --> RT["Route<br/>HTTP only"]
  RT --> SV["Service<br/>the rules and the SQL"]
  SV --> PG[("Postgres<br/>constraints and<br/>partial unique indexes")]
```

- **Routes** parse, validate and answer; **services** hold the rules and the SQL, so each
  rule is one function with no Express in sight; the **database** has the last word
  (for example, a partial unique index makes a second student in one bed impossible,
  even when two requests race).
- **No background process.** The free server sleeps, so scheduled work is one
  idempotent endpoint that GitHub Actions calls every hour. Each job works on what is
  due, so a late, missed or repeated call does no harm.
- **One origin.** React is served by the same Express app, so the session is an httpOnly,
  SameSite=Lax cookie with no CORS setup, and JavaScript can never read the token.

## ⚖️ Engineering decisions & trade-offs

The full reasoning is in [`docs/decisions.md`](docs/decisions.md).

| Decision | Why | What it costs |
|---|---|---|
| **Structured complaints, not another chat** | Limits (3 open per student, 2 new a day, 1 per category) protect the owner's time, and a daily digest replaces constant pings | Students can't discuss complaints, and the owner checks a dashboard instead of getting an alert for each one |
| **Hourly scheduled jobs, no background process** | Free servers sleep, so jobs run from GitHub Actions and are idempotent: a late or extra run does no harm | Scheduled work can be delayed; paid always-on hosting is the upgrade path |
| **Plain SQL, and the database has the last word** | Full control and visibility over every query; a unique index makes double-booking a bed impossible even when two requests race | More SQL written by hand than with an ORM |
| **Security sized to the threat** | The realistic attacker is a curious or angry student: per-student query filters, 404 instead of 403, login limits, a database role that can't drop tables, strict CSP | No two-factor login for the owner yet |
| **Money stays outside the app** | Students pay the owner's UPI directly: no gateway fees, failed payments, refunds or stored financial data | The owner confirms each payment by hand |
| **Encrypted nightly backups, tested by restore drills** | Records survive a crash, a hack or an accidental delete; encrypted because the repository is public | Up to a day of changes could be lost in the worst case |

## 🧰 Stack

| | |
|---|---|
| Server | Node 24, Express 5, TypeScript, `pg` with plain SQL (no ORM), Zod 4, bcrypt |
| Client | React 19, React Router 7, Tailwind CSS 4, Vite, self-hosted Inter and Plus Jakarta Sans fonts |
| Tests | Vitest, Supertest, Testing Library; server tests run against a real Postgres |
| Hosting | Render (Docker), Supabase (Postgres and storage), GitHub Actions |

## 🔐 Security in short

- Two roles, checked on every request; every student query is filtered by the student's
  own id, and another student's record answers 404, not 403, so ids cannot be probed.
- Individual temporary passwords, shown once and changed at first login; bcrypt cost 12
  (cost 6 for the spreadsheet import's random temporary passwords, so 300 students take
  about a second; each is replaced at cost 12 at first login).
- The app's database role cannot drop or truncate tables; migrations use a separate
  credential that is not on the server.
- Parameterised SQL only; Zod on every body and query; same-origin check on every write.
- A strict Content Security Policy on every response (scripts, styles and fonts from the
  site itself only, no inline scripts, no framing by other sites), plus HSTS, `nosniff`
  and a same-origin referrer policy.
- Uploads checked by their content, not their name; photos in a private bucket, reached
  only through 60-second signed links that stop at the 48-hour mark.
- Usage guard: photo uploads switch off at 85% of the free storage or bandwidth limit.
- Nightly backups are encrypted with `age` before they leave the workflow, because
  artifacts of a public repository can be downloaded by anyone signed in to GitHub.
- Phone numbers never appear in logs, URLs or notification text.

## 💻 Running it locally

<details>
<summary><b>Postgres, migrations, seed data and tests</b></summary>

You need Node 24, Docker and Git.

```bash
git clone https://github.com/nick10-05/HOSTELCONNECT.git
cd HOSTELCONNECT
cp .env.example .env        # works as is on your own machine; put your own JWT_SECRET in it
docker compose up -d        # Postgres 17 on localhost:5432

cd server
npm install
npm run migrate             # creates the tables and the limited hostel_app role
npm run seed:owner -- --name "Your Name" --email you@example.com   # prints a temporary password once
npm run seed:students       # optional: 200 fake students
npm run dev                 # API on http://localhost:3000

cd ../client                # in a second terminal
npm install
npm run dev                 # app on http://localhost:5173 (calls /api on port 3000)
```

Tests: `npm test` in `server` (creates and migrates its own `hostelconnect_test`
database each run) and in `client`.

</details>

## 🗂️ Repository layout

<details>
<summary><b>Where everything lives</b></summary>

```
.github/workflows/  ci.yml, jobs.yml (hourly), backup.yml (nightly), migrate.yml (by hand)
client/src/         api/, auth/, owner/, student/, components/, ui/ (shared design parts)
server/migrations/  numbered SQL files
server/scripts/     migrate, seed-owner, import-students, seed-200-students, reset-owner-password
server/src/         routes/, services/, middleware/, jobs/, lib/
server/tests/       unit and integration tests
ops/                restore-drill.sh, restore-data.sh
docs/               deploy.md, RECOVERY.md, decisions.md, import-template.csv
```

</details>

## 🛠️ Operating it

- [docs/deploy.md](docs/deploy.md): setting up Render, Supabase, secrets and backups.
- [docs/RECOVERY.md](docs/RECOVERY.md): what to do when something breaks, restoring a
  backup, the owner's lost password, rotating secrets, and a monthly checklist.
- [docs/decisions.md](docs/decisions.md): the design decisions and trade-offs, and how the
  app was built and tested.

<details>
<summary><b>Free-tier limits, honestly</b></summary>

The free Render server sleeps after 15 idle minutes and takes about a minute to wake.
Supabase pauses a project after a week without activity (the hourly jobs and nightly
backup keep it busy) and gives no backup you can download, hence the encrypted nightly
dump. GitHub switches scheduled workflows off after 60 days without a commit. Up to a
day of changes can be lost in the worst case; the restore drill in `docs/RECOVERY.md` is
how that promise is checked.

</details>
