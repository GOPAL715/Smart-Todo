# Smart Todo

**Plan your day, get reminded on time — even with the browser closed.**

Smart Todo is a task management app with calendars, recurring tasks, sharing,
and server-side reminders. You schedule a task with a date and start/end time;
the backend reminds you before, at, and after that time, and automatically
moves tasks through PENDING → IN_PROGRESS → COMPLETED / OVERDUE.

- **Live app:** https://smart-todo-murex.vercel.app
- **For users:** sign up free in the live app and create your first task in under a minute (see [Using the app](#using-the-app)).
- **For developers:** follow [Quick start](#quick-start) — you can be running locally in about five minutes.

---

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [Using the app](#using-the-app)
- [Available scripts](#available-scripts)
- [Testing](#testing)
- [Project structure](#project-structure)
- [How reminders work](#how-reminders-work)
- [Database](#database)
- [Deployment](#deployment)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [More documentation](#more-documentation)

---

## Features

### Tasks
- Full task management: create, edit, delete, start, complete, and cancel tasks.
- Priorities (LOW / MEDIUM / HIGH / URGENT) with colour-coded badges everywhere.
- Categories, tags (create them inline while writing a task, attach many per task, filter by tag).
- Subtasks: an ordered checklist on each task with a progress bar; reorder with the move buttons.
- **Smart task:** type a sentence like *"Tomorrow at 6 PM call Rahul about the project"* and the app drafts the task for you (on-device parser, no AI service). Nothing is saved until you review the draft and press **Save Task**.
- Recurring tasks (daily / weekly / monthly): the next occurrence is generated automatically on the server when the current one ends. You can **skip a single occurrence** without cancelling the whole series, or **cancel the series** for good. Recurrence is timezone/DST-safe.

### Calendar and planning
- Month, **Week**, and **Day** calendar views (week starts on Sunday).
- Click a day to see its tasks at your timezone's local times.
- **Drag a task onto another day to reschedule it** (completed/cancelled tasks can't be moved).
- Dashboard with today's tasks, upcoming and overdue tasks, statistics, a productivity panel (Today / This week / This month), and an upcoming-workload summary.
- Task list with search, filters (status, priority, category, tag), sorting (due date, priority, title, recency), and tabs (all, today, upcoming, completed, overdue, shared). Lists paginate with a "showing X of Y" total and Load more — large accounts never silently truncate.

### Reminders and notifications
- Per-task reminders: 1 day, 2 hours, 1 hour, 30 min, 15 min, 10 min, 5 min, or at start.
- Automatic not-started alert (10 minutes after start, if not started) and overdue detection.
- Reminders are processed **on the server every minute** — no browser open, no app polling needed (see [How reminders work](#how-reminders-work)).
- Notification centre with unread count, mark read / mark all read, and delete.
- **Browser push notifications** (optional, Settings → Browser notifications): the same reminders arrive as system notifications even with the browser closed.
- **Email reminders** (optional, Settings → Email reminders, off by default): a digest email for opted-in users. Inert until the owner configures Resend (see [Environment variables](#environment-variables)).

### Sharing
- Share any task with another registered user by email as **view-only** or **can-edit**.
- The recipient sees shared tasks in their lists and is notified once. Only the owner can delete a task or change sharing settings.

### Account and personalization
- Sign up, log in, log out, and password reset via emailed link. Passwords need at least 10 characters with mixed case, a number, and a symbol (strength meter shown); sign-in is unaffected for existing accounts.
- **Per-user timezone** (default Asia/Kolkata): task times are stored in UTC and always displayed in your zone. Changing it in Settings never moves existing tasks.
- Light, dark, and system themes, saved across sessions.
- Accessibility: skip-to-content links, landmarks, visible focus, labelled form errors, Escape-to-close panels.
- Installable **PWA** with an offline app shell. Note: API data is deliberately *not* cached offline (see [Security](#security)), and creating tasks is blocked while offline.

---

## Tech stack

| Area | Technology |
|---|---|
| Frontend | React 19, TypeScript, Tailwind CSS 4, React Router 7, TanStack Query 5 |
| Build / PWA | Vite 8, vite-plugin-pwa (Workbox) |
| Backend | Supabase — PostgreSQL, Auth, Edge Functions (Deno) |
| Scheduling | pg_cron + pg_net calling the `process-reminders` Edge Function every minute |
| Icons / dates | lucide-react, date-fns / date-fns-tz |
| Tests | Vitest (unit), pgTAP (database), Playwright (end-to-end) |
| CI / deploy | GitHub Actions (validation only), Vercel (hosting), Dependabot (weekly dependency PRs) |

Node **22** is required (see `.nvmrc`); Vite 8 and Vitest 5 need a current Node 22.

---

## Prerequisites

| You need | Why |
|---|---|
| Git | Clone the repository |
| Node.js 22 LTS + npm | Run the app and its tests (`nvm use` reads `.nvmrc` if you use nvm) |
| A Supabase project **or** Docker | The app needs a backend. Use a hosted Supabase project (simplest), or run the whole backend locally in Docker (best for contributors — see [Option B](#option-b-local-supabase-with-docker)) |
| Supabase CLI | Only as `npx supabase@3.5.0` — no global install needed. This is the version CI and the runbook use |

---

## Quick start

### Option A — Hosted Supabase (fastest)

```bash
git clone https://github.com/GOPAL715/Smart-Todo.git
cd Smart-Todo
npm ci                  # install exactly the pinned dependencies (same as CI)
cp .env.example .env    # Windows PowerShell: Copy-Item .env.example .env
```

Fill `.env` with your hosted project's values (**Supabase Dashboard → Project Settings → API**):

```ini
VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<your anon / publishable key>
```

The database schema is **not** created by the frontend. A fresh Supabase project still needs the migrations in `supabase/migrations/` applied (the project owner does this once — see [Deployment](#deployment)). If you are just exploring the live app, skip setup entirely and use https://smart-todo-murex.vercel.app.

### Option B: Local Supabase with Docker

Recommended for development. Requires Docker running. This starts a disposable local backend (Postgres, Auth, API, Studio, mail catcher) with this project's pinned ports:

```bash
npx --yes supabase@3.5.0 start --yes          # start local stack
npx --yes supabase@3.5.0 db reset --local --yes  # apply all 30 migrations from scratch
npx --yes supabase@3.5.0 status -o env        # print local URL + anon key
```

Copy `API_URL` → `VITE_SUPABASE_URL` and `ANON_KEY` → `VITE_SUPABASE_ANON_KEY` into `.env`, then:

| Local service | URL |
|---|---|
| API (Kong) | http://127.0.0.1:24321 |
| Postgres | postgresql://postgres:postgres@127.0.0.1:24322/postgres |
| Studio (database UI) | http://127.0.0.1:24323 |
| Mailpit (captured emails, local only) | http://127.0.0.1:24324 |

Local emails are captured by Mailpit, never sent. Stop the stack with `npx --yes supabase@3.5.0 stop --yes`.

> **Why ports 243xx?** Supabase's defaults (54321–54329) sit inside Linux's ephemeral port range, where an unrelated connection on a CI runner can already occupy e.g. 54322 — Docker then fails with "address already in use" on every retry. Ports below 32768 can never be handed out that way. Details are commented in [`supabase/config.toml`](supabase/config.toml).

### Run the app

```bash
npm ci          # if you haven't yet
npm run dev     # development server → http://localhost:5173
```

Open http://localhost:5173, sign up, and create a task. If the app shows a configuration notice instead of the login form, your `.env` is missing or wrong — see [Troubleshooting](#troubleshooting).

Production build checks:

```bash
npm run build   # production bundle → dist/
npm run preview # serve the production build locally
```

---

## Environment variables

Only two variables are required, and both are safe to ship in the browser:

| Variable | Required | What it is |
|---|---|---|
| `VITE_SUPABASE_URL` | Yes | Your Supabase project URL (hosted) or `API_URL` from local `supabase status` |
| `VITE_SUPABASE_ANON_KEY` | Yes | The anon/publishable key (public by design; Row Level Security protects data) |

Optional frontend variables:

| Variable | Effect |
|---|---|
| `VITE_VAPID_PUBLIC_KEY` | Enables browser push subscriptions UI. Without it, Settings explains push is not configured for this deployment. Set it in your host's env (e.g. Vercel) at build time |
| `VITE_SENTRY_DSN` | Enables browser error reporting to Sentry (lazy-loaded, errors only). Unset = completely inert |

Server-only secrets — **never** put these in `.env` or any `VITE_` variable:

| Secret | Where it lives |
|---|---|
| Service-role key | Supabase Edge Function secrets only |
| Scheduler token | Generated inside the database, stored in Vault; never reaches the browser |
| `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Edge Function secrets (matching public key is the frontend variable above) |
| `RESEND_API_KEY`, `RESEND_FROM` | Edge Function secrets; email reminders stay inert until both are set and the sending domain is verified in Resend |
| `SENTRY_DSN` | Edge Function secret for server-side error reporting |

`.env` is gitignored. Copy `.env.example` as the starting template. See the [operations runbook](supabase/ops/RUNBOOK.md#6-configuration-and-secrets) for the full secrets list.

---

## Using the app

| Goal | How |
|---|---|
| Create a task | **Tasks → New**: title, date, start/end time, priority, category, tags, reminder offsets, optional recurrence. Or **Smart task**: describe it in a sentence, review the draft, then Save |
| Plan by day/week | **Calendar**: switch Month / Week / Day; click a date for details; drag a task to another day to reschedule it |
| Catch up | **Dashboard** for today/upcoming/overdue + productivity stats; **Notifications** bell for the unread count |
| Share a task | Open the task → Share → enter the other user's email → choose view-only or can-edit |
| Skip one occurrence | Open that occurrence → **Skip occurrence** (series continues). **Cancel series** ends it permanently |
| Change timezone/theme | **Settings → Timezone / Theme** (light, dark, or system) |
| Turn on push/email | **Settings → Browser notifications** (per device/browser) and **Settings → Notifications → Email reminders** (per account, off by default) |
| Forgot password | **Login → Forgot password** → follow the emailed link → set a new password (min. 10 characters) |

---

## Available scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the Vite development server |
| `npm run build` | Build the production bundle to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm test` | Run unit tests (Vitest, run once — not watch mode) |
| `npm run test:e2e` | Run Playwright end-to-end smoke tests (needs a local Supabase stack — see [Testing](#testing)) |
| `npm run typecheck` | TypeScript type check (no emit) |
| `npm run lint` | ESLint over the whole repo |

---

## Testing

CI runs every gate below on each pull request and push to `main`, and fails on any non-zero exit. Run them locally before opening a PR:

```bash
npm test            # unit tests
npm run typecheck
npm run lint
npm run build
```

**Database tests (pgTAP)** — in `supabase/tests/`, against a *disposable local* database only (never production):

```bash
npx --yes supabase@3.5.0 start --yes
npx --yes supabase@3.5.0 db reset --local --yes
npx --yes supabase@3.5.0 test db --local supabase/tests
```

**End-to-end tests (Playwright)** — `e2e/app.e2e.ts` drives the real production build against a local Supabase stack (signup, task creation, timezone/theme persistence, calendar drag-reschedule, and more). CI does this automatically; locally:

```bash
npx playwright install chromium     # first time only (CI also installs OS deps)
npx --yes supabase@3.5.0 start --yes
npx --yes supabase@3.5.0 db reset --local --yes
# export E2E_SUPABASE_URL / E2E_SUPABASE_ANON_KEY from `supabase status -o env`
npm run test:e2e
```

The Playwright config builds and previews the app on port 4173 and points it at the local stack; tests run serially (1 worker) and each signs up its own throwaway user.

---

## Project structure

```
src/
├── components/   Reusable UI (ui/: TaskCard, ShareTaskPanel, WorkloadInsight, ReviewPanel;
│                 auth helpers, ErrorBoundary, lazy-route components)
├── pages/        Route pages: DashboardPage, TaskListPage, TaskFormPage, SmartTaskPage,
│                 TaskDetailPage, CalendarPage, SettingsPage, LoginPage, SignupPage,
│                 ForgotPasswordPage, ResetPasswordPage
├── layouts/      AppLayout (sidebar shell, notifications, offline banner)
├── hooks/        useAuth, useTheme, useUserTimezone, useOnlineStatus, usePagedCollection, …
├── services/     Supabase client + data layer (taskService, tagService, subtaskService,
│                 notificationService, shareService, pushService, profileService, queryKeys)
├── routes/       ProtectedRoute (login guard for /app/*)
├── types/        Shared TypeScript types
└── utils/        dateTime/timezone helpers, dashboard analytics, pagination, env validation,
                  password policy, Sentry wiring, PWA cache handling
```

Outside `src/`:

```
supabase/
├── migrations/   30 ordered, immutable SQL migrations (schema + RLS + scheduler)
├── functions/    process-reminders Edge Function (Deno) + its unit tests
├── tests/        pgTAP suites — local/disposable database only
├── ops/          RUNBOOK.md, health_check.sql, health-check gate
└── config.toml   Local stack settings (ports 243xx — see the comment in the file)
.github/workflows/  SmartTodo CI (validation) + Production Health (15-min schedule)
e2e/              Playwright smoke suite
```

Main app routes: `/login`, `/signup`, `/forgot-password`, `/reset-password`, and behind login: `/app/dashboard`, `/app/tasks`, `/app/tasks/new`, `/app/tasks/smart`, `/app/tasks/:id`, `/app/tasks/:id/edit`, `/app/calendar`, `/app/settings`.

---

## How reminders work

Reminders are server-side first; the browser is only a fallback.

```
pg_cron (every minute, inside Postgres)
  → invoke_reminder_processor() reads the scheduler token from Vault
  → pg_net POSTs to the process-reminders Edge Function
  → token checked (constant-time), then process_all_due_reminders() runs
  → in-app notification + task status transitions
  → best-effort fan-out: Web Push, and an email digest for opted-in users
  → materialize_recurring_tasks() creates the next occurrence when one ends
```

Key properties:

- When you save a task, reminder rows are created at *start − offset* for each selected offset, plus automatic NOT_STARTED (+10 min) and OVERDUE (at end) reminders.
- Processing locks due rows `FOR UPDATE SKIP LOCKED` and marks them sent in the same transaction, so concurrent ticks can never double-notify — exactly one notification per reminder.
- A failed tick loses nothing: unsent reminders stay pending and fire on a later tick. Every attempt is logged in `reminder_scheduler_runs`.
- While the app is open, it also calls a user-scoped RPC for its own reminders as a convenience. Closing the browser changes nothing.

For verification and recovery procedures, see the [operations runbook](supabase/ops/RUNBOOK.md).

---

## Database

PostgreSQL (Supabase) with **Row Level Security on every table** — access control lives in the database policies, not the UI. Main tables: `profiles`, `tasks`, `tags`, `task_tags`, `subtasks`, `task_reminders`, `notifications`, `task_shares` (read-only to clients; sharing goes through RPCs), `push_subscriptions`, and `reminder_scheduler_runs` (scheduler bookkeeping, no client policies).

Schema changes are **ordered, immutable migrations** in `supabase/migrations/`. Never edit a migration that has been applied anywhere — add a new numbered migration instead. The committed `supabase/config.toml` is intentionally minimal: **do not `supabase config push` it as-is**, or you would reset the hosted Auth settings (Site URL, redirect allowlist, email confirmations). To change remote auth config, `supabase config pull` first, edit, then push.

---

## Deployment

**Frontend (Vercel).** `vercel.json` rewrites all paths to `index.html` (SPA routing) and sets security/cache headers. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (plus optional push/Sentry variables) in the hosting provider for Production/Preview, then deploy `main`. Live production: https://smart-todo-murex.vercel.app.

**Backend (Supabase, manual — CI never touches production):**

1. Apply migrations to the hosted project (Supabase CLI `db push` or the dashboard SQL editor) and confirm migration status per the runbook.
2. Deploy the Edge Function: `supabase functions deploy process-reminders` (the scheduler, Vault token, and every-minute cron are created by the migrations).
3. Set Edge Function secrets as needed (service-role key is provided by Supabase; add `VAPID_*`, `RESEND_*`, `SENTRY_DSN` only if you enable those features).
4. In **Authentication → URL Configuration**, set the Site URL to your production origin and allow-list `…/reset-password` on the production origin plus `http://localhost:5173/reset-password` for local development. Keep the minimum password length at 10 to match the app policy.

**GitHub Actions.** *SmartTodo CI* (`.github/workflows/ci.yml`) is a validation gate only — three jobs (unit/type/lint/build; pgTAP against a disposable local stack; Playwright E2E) on every PR and `main` push, with no deploy step. *SmartTodo Production Health* (`.github/workflows/health-monitor.yml`) runs the read-only `supabase/ops/health_check.sql` every 15 minutes against production and fails on any `FAIL` row; it needs the `DATABASE_URL` repository secret (Supabase pooler connection string) configured in repo settings. Dependabot opens grouped weekly dependency PRs — merge only when CI is green.

---

## Security

- **Row Level Security is the boundary.** Every table has owner-scoped policies for the `authenticated` role; the `/app/*` route guard is only a usability redirect to `/login`. Tasks also enforce valid status transitions with a database trigger, so the API cannot be used to bypass the workflow.
- **Only publishable keys in the browser.** The anon key is public by design and safe to ship; the service-role key, scheduler token, and VAPID private key never leave the server.
- **Scheduler protection.** `process_all_due_reminders()` has no EXECUTE grant for browser roles; only the Edge Function (service role or the Vault-token scheduler caller, compared in constant time) can run it.
- **No account enumeration.** Signup, password reset, and task sharing return identical responses whether or not an email is registered; user-facing errors are fixed messages.
- **Response headers** (`vercel.json`): `nosniff`, strict referrer policy, `X-Frame-Options: DENY`, camera/microphone/geolocation denied, immutable caching for hashed assets.
- **PWA caching is deliberately narrow:** the app shell is precached, but no authenticated API response is runtime-cached, so one account's data can never be served to another from a shared cache. Sign-out clears auth caches.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| App shows a configuration notice / can't log in | `.env` is missing or wrong. Copy `.env.example`, set `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY`, then **restart** `npm run dev` (Vite reads env at startup) |
| `supabase start` fails: Docker error | Start Docker Desktop/daemon first, then retry. `docker ps` should work before you run Supabase commands |
| "failed to bind host port … 24321 already in use" (local) | An old local stack is still running: `npx --yes supabase@3.5.0 stop --yes`, then start again |
| "failed to bind host port 0.0.0.0:54322 … address already in use" (CI or old checkout) | Known ephemeral-port collision on old checkouts. Pull the latest `main` — ports moved to 243xx in `supabase/config.toml` to eliminate it; retrying on the same runner cannot fix the old ports |
| Password-reset email link returns to login / wrong page | Add the redirect URLs in **Supabase → Authentication → URL Configuration**: your production `…/reset-password` and `http://localhost:5173/reset-password`, with Site URL set to the production origin |
| Browser push option missing in Settings | Push needs a supported browser, site permission, and `VITE_VAPID_PUBLIC_KEY` set **at build time** (rebuild/redeploy after setting it) |
| Email reminders never arrive | Off by default: enable it in Settings, and the owner must set `RESEND_API_KEY` + `RESEND_FROM` Edge Function secrets with a verified Resend domain |
| pgTAP / E2E tests hit the wrong database | Always use the local stack (`supabase status` shows `127.0.0.1:24322`). Never point database tests at production |
| Offline behaviour surprises | By design: the shell opens offline, but API data is not cached and task creation is disabled until you're back online |

Still stuck? The [operations runbook](supabase/ops/RUNBOOK.md) covers scheduler diagnosis, recovery procedures, migration status, and the full secrets reference.

---

## Contributing

1. Branch from `main`; install with `npm ci`.
2. Keep the quality gates green before opening a PR: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` — plus the pgTAP and/or Playwright suites if you touch database or UI flows.
3. Database changes: add a **new** migration file; never edit an applied one. Every table needs RLS policies.
4. Use the repo's commit style: `feat(scope): …`, `fix(ci): …`, `chore(deps): …`.
5. Open the PR against `main`; merge only when SmartTodo CI is green. Dependabot's weekly PRs follow the same rule.

---

## More documentation

- [`supabase/ops/RUNBOOK.md`](supabase/ops/RUNBOOK.md) — scheduler operations, health checks, recovery, configuration & secrets, pgTAP testing
- [`supabase/ops/health_check.sql`](supabase/ops/health_check.sql) — read-only production PASS/WARN/FAIL checks
- [`.github/workflows/ci.yml`](.github/workflows/ci.yml) — the CI validation gate
- [`.env.example`](.env.example) — required frontend variables template

No license file is included in this repository; treat the code as private unless the owner states otherwise.
