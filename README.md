# AccessDeck

A CS408 subscription access and usage management project using React, Express,
TypeScript, and PostgreSQL.

For EC2 deployment, logs, backups, HTTPS, and reboot checks, see [Setup and operations](docs/operations.md).
The [final schema and wireframe scope](docs/schema-and-scope.md) documents the finished
core application. See the [final regression review](docs/final-review.md) for checks
and fixes. No stretch goals are planned.

## Prerequisites

- Linux and Bash. On Windows, use Ubuntu in WSL.
- Node.js **24** and npm are recommended (`.nvmrc`); Node.js **22.13+ on 22.x** also works.
- PostgreSQL **14+** server tools, including `initdb` and `pg_ctl`.
- Git and internet access to download dependencies.

On Ubuntu, install Git and PostgreSQL with:

```bash
sudo apt update
sudo apt install -y git postgresql ca-certificates
```

Install Node.js using the [official instructions](https://nodejs.org/en/download).
With nvm, run `nvm install 24` and `nvm use 24`. In WSL, install and use the Linux
versions of Node.js, npm, and PostgreSQL.

## Run from a fresh clone

```bash
git clone https://github.com/Davisgrmn/AccessDeck.git
cd AccessDeck
./start.sh
```

Run as your normal user, **without sudo**. Open **http://localhost:3000/** when the
script prints the ready message. Press **Ctrl+C** to stop.

The script checks prerequisites, installs project dependencies, builds the app,
creates and seeds a private PostgreSQL database, and starts the server. No manual
`.env`, database, migration, or build setup is needed. AWS access is not required
to run locally.

Running it again preserves data and credentials. Generated `.env` and `.local/`
files are ignored by Git; keep them together and never commit them or private keys.

## Checks

```bash
npm run lint
npm run typecheck
npm test
npm run test:management
npm run test:exports
npm run test:checkpoint5
```

Tests include a temporary PostgreSQL instance and leave your application database
untouched. They cover authentication, role/organization restrictions, draft forms,
published versions, customer search, UTC quotas, concurrent exports, duplicate retries,
and usage-preserving plan assignment. Export checks use isolated databases.

For the browser workflow, install Chromium once with `npx playwright install chromium`,
then run `npm run test:e2e`. This builds the app and tests all twelve pages, plan
changes, access, exports, usage, and activity on an ordinary HTTP origin using a
temporary database. It leaves local accounts and data untouched.

## Accounts and pages

- `/register`: create a customer account and a new organization on the Free plan.
- `/login`: sign in; use **Sign out** in the header to end the session.
- `/dashboard`: customer or manager summary and role-specific navigation.
- `/organization`: the signed-in customer's subscription and private report previews.
- `/reports`: organization report previews, expanded summaries, CSV exports, and retry/concurrency checks.
- `/usage`: current UTC allowance and dated exports with saved CSV downloads.
- `/billing`: customers preview and confirm demonstration upgrades, downgrades,
  and a return to Free; consumed monthly usage is preserved and no payment is collected.
- `/events`: manager history of actual changes, access decisions, and exports,
  filtered by organization, action, outcome, UTC dates, or search text, with pagination.
- `/plans`: published catalog for customers; draft management and version history for managers.
- `/plans/new`: manager plan builder; save a draft, then publish its fixed settings.
- `/features`: manager feature create/edit forms, unused-definition deletion, and archiving.
- `/manage`: manager customer search with name/plan/status filters and pagination.
- `/organizations/<id>`: customer details; managers can edit the organization name,
  assign a published demonstration plan/status, and inspect real recent activity.
- `/organizations/<id>/reports` and `/organizations/<id>/usage`: the selected
  organization's reports and usage; manager links are on customer details.

On customer details, managers can use **Explain feature access** to check a capability
without consuming quota. Exports check the assigned version and active subscription
in the backend. Successful CSV generation consumes one unit; denials consume none.
Retries recover the saved CSV without counting again, including after a month/plan
change. **Try two simultaneous exports** makes two real attempts; with one unit
remaining, exactly one succeeds. A one-export plan assigned to a fresh customer is
a convenient demonstration. **Try a new export** displays a backend quota denial.

Use **Edit draft** or **View version** on Plans to open a specific version. Publishing
a newer version leaves existing assignments unchanged; explicit plan changes preserve
the current UTC month's consumed usage. Demonstration assignments collect no payment.

Registration never grants manager permissions or joins an existing organization by
name. The backend checks roles and organization ownership on every protected request.
Public report samples on `/` are explicitly fictional; registered organizations'
reports remain private. Sessions are stored in PostgreSQL, expire after 12 hours,
and survive application restarts. Passwords use salted scrypt hashes.

Create a manager in a **second local terminal while the app is running**:

```bash
npm run manager:create
```

Enter a name, email, and a password of 12–128 characters at the prompts. Password
entry is hidden. This command can activate the inactive `manager@example.test`
fixture or create a new manager; it refuses to overwrite active accounts or promote
customers. Seeded customer accounts are inactive and have no default passwords.
