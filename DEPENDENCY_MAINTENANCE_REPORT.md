# Smart Todo Task Management Dependency Maintenance Report

## Phase 1 — safe within-major updates (completed locally, branch `chore/upgrade-phase-1`)

All packages were updated to the latest release permitted by the existing semver
ranges in `package.json` (`npm update`). No major version was crossed.
`npm outdated` now reports `current == wanted` for every direct dependency; the
only remaining entries are the deliberate majors tracked in Phases 2–3 below.

| Package | Before | After (Phase 1) | Notes |
|---|---:|---:|---|
| `vite` | 5.4.8 | 5.4.21 | Latest 5.x |
| `postcss` | 8.4.47 | 8.5.34 | Fixes high-severity CSS advisories |
| `@supabase/supabase-js` | 2.57.4 | 2.120.0 | Latest 2.x. Unpacked size grew (282 KB → 703 KB); main bundle 474 KB → 582 KB minified (139 KB → 166 KB gzip). Monitor in Phase 2 |
| `eslint-plugin-react-hooks` | 5.1.0 release candidate | 5.2.0 | Release-candidate dependency removed |
| `typescript` | 5.6.3 | 5.9.3 | Latest 5.x; TypeScript 7 deferred (see Phase 2) |
| `typescript-eslint` | 8.8.1 | 8.75.0 | Latest 8.x |
| `@types/react` / `@types/react-dom` | 18.3.11 / 18.3.0 | 18.3.32 / 18.3.7 | Latest React 18-compatible types |
| `eslint` / `@eslint/js` | 9.12.0 | 9.39.5 | Latest 9.x |
| `@tanstack/react-query` | 5.103.2 | 5.108.7 | Latest 5.x |
| `react-router-dom` | 7.18.4 | 7.18.7 | Fixes high-severity React Router advisories |
| `tailwindcss` | 3.4.17 | 3.4.19 | Latest 3.x; Tailwind 4 is Phase 3b |
| `@vitejs/plugin-react` | 4.3.2 | 4.7.0 | Latest 4.x (pairs with Vite 8 in Phase 2) |
| `@types/node` | — (transitive only) | 22.20.7 (explicit devDependency) | The old lockfile carried `@types/node` transitively; the update pruned it and `themeColorScheme.test.ts` (`node:fs`, `process`) failed typecheck. Now declared directly — also a peer requirement for Vite 8 / Vitest 5 |
| `react` / `react-dom` | 18.3.1 | 18.3.1 | Unchanged — React 19 is Phase 3a |
| `lucide-react` | 0.446.0 | 0.446.0 | Unchanged — 1.x is Phase 3a |
| `date-fns` / `date-fns-tz` | 4.4.0 / 3.2.0 | 4.4.0 / 3.2.0 | Already latest |

### Audit findings

`npm audit` improved from **18 vulnerabilities (2 low, 8 moderate, 7 high,
1 critical)** to **9 (6 moderate, 1 high, 2 critical)**; with `--omit=dev`,
from 18 to **6**. Phase 1 cleared the production-relevant highs (`postcss`,
`react-router`, `nanoid`, `ws`, `source-map-js`, `cross-spawn`).

At Phase 1 the remaining findings all required Phase 2 majors and had to not
be "fixed" with `npm audit fix --force` (it would downgrade `vite-plugin-pwa`
to 1.1.0). Phase 2 resolved the Vite/Vitest chains; as of Phase 2, `npm audit`
reports **4 moderate** findings only: `glob <=14.0.5` / `minimatch` via
`workbox-build@7.4.1` (a dependency of `vite-plugin-pwa`, used at build time
to generate the service worker — no vulnerable code ships to the browser).
There is no fixed `workbox-build` release to move to yet; revisit when
Workbox publishes one.

### Phase 1 validation (local, Node 24)

- `npm run typecheck` — pass (after adding explicit `@types/node`)
- `npm run lint` — pass
- `npm test` — 641/642 pass; the one failure is the pre-existing flaky
  5 s timeout in `src/components/lazyRoutes.test.ts` (`TaskListPage resolves
  to a component`), which passes 9/9 in isolation and failed identically
  before the upgrade
- `npm run build` — pass; PWA precache 25 entries (836 KiB, up from 730 KiB —
  see the `@supabase/supabase-js` size note above)
- Still required before merge: Vercel preview smoke test (login, task CRUD,
  reminders, sharing, recurrence, timezone, PWA offline) and CI (`npm ci`
  from the new lockfile, pgTAP suites)

## Phase 2 — toolchain majors (completed locally, same branch)

| Package | Before | After (Phase 2) | Notes |
|---|---:|---:|---|
| `vite` | 5.4.21 | 8.4.2 | Rolldown-based; build ~2s (was ~5s) |
| `@vitejs/plugin-react` | 4.7.0 | 6.3.1 | Requires Vite ^8; Oxc transform by default |
| `vitest` | 3.2.7 | 5.1.2 | Requires Vite ^6.4/^7/^8 and Node ^22.12/^24 |
| `vite-plugin-pwa` | 1.3.0 | 2.0.0 | Generated `sw.js` verified equivalent: same precache entries, fonts `CacheFirst`, Supabase `NetworkOnly`, `/api` navigate denylist |
| `eslint` / `@eslint/js` | 9.39.5 | 10.16.0 / 10.0.1 | Flat config unchanged |
| `eslint-plugin-react-hooks` | 5.2.0 | 7.1.1 | New Compiler rules (see below) |
| `eslint-plugin-react-refresh` | 0.4.26 | 0.5.8 | |
| `globals` | 15.15.0 | 17.15.0 | |
| `typescript-eslint` | 8.75.0 | 8.75.0 | Unchanged; its peer range (`typescript >=4.8.4 <6.1.0`, `eslint ^10`) confirms holding TypeScript at 5.9 |

Node floor raised: CI now uses Node 22 (`.github/workflows/ci.yml`, both
jobs) and `.nvmrc` pins `22`, because Vite 8 requires `^20.19 || >=22.12`
and Vitest 5 requires `^22.12 || ^24`.

### New lint rules adopted, not suppressed

`eslint-plugin-react-hooks` 7's recommended set includes the React Compiler
rules `set-state-in-effect` and `refs`. They flagged 5 sites in 4 files; all
were fixed using React's documented replacement patterns rather than by
disabling rules:

- `src/hooks/useDismissable.ts` — latest-callback ref now updated in an
  effect instead of during render (`react-hooks/refs`).
- `src/layouts/AppLayout.tsx` — mobile drawer closes during render when the
  pathname changes (state-adjustment pattern), replacing the effect.
- `src/pages/SettingsPage.tsx` — timezone selection syncs during render when
  the profile value changes, replacing the effect.
- `src/pages/TaskFormPage.tsx` — new-task date default and the edit-load
  `"loading"` state are entered during render when their context key
  (edit mode/timezone; task id/attempt) changes, replacing two effects.
  Manual edits are unaffected: adjustments run only when the context changes.

### Phase 2 validation (local, Node 24)

- `npm ci` from the new lockfile — pass
- `npm run typecheck` — pass
- `npm run lint` — pass (0 problems under ESLint 10 + Compiler rules)
- `npm test` — **642/642 pass** under Vitest 5 (the previously flaky
  `lazyRoutes.test.ts` timeout did not recur)
- `npm run build` — pass; main chunk 555 KB minified / 158 KB gzip,
  PWA precache 25 entries, service-worker rules verified in `dist/sw.js`
- `npm audit` — 4 moderate (`glob`/`minimatch` via build-time `workbox-build`, see above)
- `npm outdated` — only Phase 3 majors remain (`react`/`react-dom` 19,
  `@types/react(-dom)` 19, `lucide-react` 1.x, `tailwindcss` 4,
  `typescript` 7 held, `@types/node` 22 held for the CI Node 22 line)
- Still required before merge: CI on Node 22 and a Vercel preview smoke test

## Phase 3a — React 19 (completed locally, same branch)

| Package | Before | After (Phase 3a) | Notes |
|---|---:|---:|---|
| `react` / `react-dom` | 18.3.1 | 19.3.1 | Single deduped copy across Router/Query/lucide |
| `@types/react` / `@types/react-dom` | 18.3.32 / 18.3.7 | 19.3.3 / 19.3.0 | Typecheck passes unchanged — no `defaultProps`/`propTypes`/global `JSX` namespace usage in the codebase |
| `lucide-react` | 0.446.0 | 1.89.0 | All 16 import sites compile unchanged; the pre-rename aliases the app uses (`AlertTriangle`, `CheckCircle2`, `XCircle`, `Edit`, `Trash2`) are still exported in 1.89 |

No application source changes were required. Validation (local, Node 24):
`npm run typecheck`, `npm run lint`, and `npm test` (**642/642**) pass;
`npm run build` passes with main chunk 637 KB minified / 182 KB gzip
(React 19 is larger; `sideEffects: false` tree-shaking in lucide is intact).
`npm outdated` now lists only Tailwind 4 (Phase 3b), held `typescript` 7,
and held `@types/node` 22.

## Phase 3b — Tailwind 4 (completed locally, same branch)

| Package | Before | After (Phase 3b) | Notes |
|---|---:|---:|---|
| `tailwindcss` | 3.4.19 | 4.3.5 | CSS-first configuration |
| `@tailwindcss/postcss` | — | 4.3.5 (new) | Replaces the v3 PostCSS plugin |
| `autoprefixer` | 10.7.1 | removed | v4 handles vendor prefixing internally |
| `postcss` | 8.5.34 | 8.5.34 | Unchanged |

Migration details:

- `tailwind.config.js` deleted; the palette (all 62 hex values verified
  identical), `--font-sans` (Inter first), and the four `--animate-*` tokens
  with their `@keyframes` now live in `@theme` in `src/index.css`.
- Class-based dark mode preserved via
  `@custom-variant dark (&:where(.dark, .dark *))` (v4 defaults to the
  media query).
- v4's changed default border color (gray-200 → currentColor) is restored
  to the v3 `#e5e7eb` in the base layer, so bare `border` utilities render
  as before; explicit border colors still win (utilities layer).
- The shared `.btn` base became a `@utility btn`, because v4's `@apply`
  cannot reference component-layer classes and the markup uses
  `btn-primary`/`btn-secondary`/`btn-danger`/`btn-ghost` without `btn`.
  All other component classes (`.input`, `.card`, `.badge`, `.label`) are
  unchanged. The `color-scheme`/`html.dark` picker rules are byte-identical.

CSS bundle grew slightly under v4 (36.7 KB → 44.3 KB minified), as expected
from v4's `@property` registrations.

Validation (local, Node 24): `npm ci`, `npm run typecheck`, `npm run lint`,
and `npm test` (**642/642**, including `themeColorScheme.test.ts` against the
new stylesheet) pass; `npm run build` passes. The generated CSS was checked
for `.btn-primary` (inlined utility styles incl. `display:inline-flex`),
`animate-fade-in`/`animate-slide-down` + keyframes, dark-variant selectors,
arbitrary values (`max-h-[70vh]`), and the `color-scheme` rules. A browser
smoke test against the dev server confirmed both themes compute correctly
(body `rgb(248,250,252)` light / `rgb(2,6,23)` dark, `color-scheme`
light/dark following the `.dark` class, Inter font, no console errors);
the local `.env` holds placeholder Supabase values, so the login form itself
sits behind the app's "Setup required" notice in this environment — the
authenticated screens still need the Vercel preview smoke test.

## Phase 4 — backend (completed locally, same branch; redeploy pending)

- `supabase/functions/process-reminders/index.ts`: pinned
  `npm:@supabase/supabase-js@2.57.4` → `@2.120.0`, matching the frontend.
  The function only uses `createClient` + `rpc`, both unchanged across
  2.x. Verified three ways locally: `deno check` passes against 2.120.0
  types; served on the local stack (Edge Runtime 1.80.0) it returned
  `200 {"processed":0,…}` for a service-role bearer and `401` for an
  anon-only call and for a wrong scheduler token (the Vault-token lookup
  path included). Deployed to the hosted production project on
  2026-12-10 (`supabase functions deploy process-reminders --yes`):
  function version 8, `ACTIVE`, `verify_jwt: true`; an unauthenticated
  probe returns 401 from the gateway JWT check as expected.
- Supabase CLI pin in CI (`SUPABASE_CLI_VERSION`) and the RUNBOOK updated
  2.117.0 → 3.5.0. CLI 3 was verified end-to-end locally before bumping:
  disposable stack started, all 26 migrations applied via `db reset`,
  pgTAP suites pass (6 files, 86 tests). The CLI prints a `--local`
  deprecation warning ("will be removed in v4"); the flag still works in
  v3, so the workflow is unchanged apart from the version.
- No database migrations were needed or added for any npm upgrade.
- Unchanged, still manual: the production health monitor's `DATABASE_URL`
  repository secret (see README) — no code change can arm it.

## TypeScript 7 — side-by-side with the TS 6 API

`typescript-eslint` 8.75 hard-fails on TypeScript 7.0 (peer `<6.1.0`; TS 7
ships no JS API — upstream support is tracked for TS ≥7.1). Following
Microsoft's side-by-side guidance for the 6.0/7.0 transition:

- The `typescript` devDependency is now `^6.0.3` — the last release line
  shipping the JS compiler API that typescript-eslint consumes (its peer
  range is satisfied).
- `@typescript/native` (`npm:typescript@^7.0.2`) provides the `tsc` binary,
  so `npm run typecheck` runs the native TS 7 compiler.
- `tsconfig.app.json`: removed `baseUrl` (deleted in TS 7; `paths` are now
  `./src/*`, relative to the tsconfig) and added explicit `"types": ["node"]`
  (TS 7 dropped automatic `@types` inclusion).

Verified: clean `npm ci`, `tsc` reports 7.0.2 while the API package reports
6.0.3, typecheck/lint/642 tests/build all pass. One wrinkle: estree also
declares an optional `@typescript/native` peer matching only 7.1 dev builds;
with the 7.0.2 alias present, CI's npm 10 rejected the lockfile as out of
sync. The `overrides` entry in `package.json` pins that optional peer to
`npm:typescript@^7.0.2` (the alias already in the tree), which satisfies
npm 10 and npm 12 `ci` alike (both simulated locally). Simplify this split
once typescript-eslint supports TS ≥7.1 natively.

## Web Push notifications (added on the improvements branch)

- Migration 027: `push_subscriptions` (RLS owner-scoped CRUD, unique
  `(user_id, endpoint)`) + `notifications.push_sent_at` with a partial
  index. pgTAP suite `push_subscriptions.sql`: 8 assertions, passing.
- Service worker moved from generateSW to `injectManifest` (`src/sw.ts`)
  recreating the previous precache/runtime rules verbatim, plus `push` /
  `notificationclick` handlers (same-origin URL sanitization). Playwright
  asserts SW registration in the production build.
- `pushService` + Settings → Browser notifications UI (subscribe /
  unsubscribe, honest unsupported/unconfigured states).
- Sender: `process-reminders` fans out to Web Push (web-push 3.6.7) after
  the scheduler RPC commits in-app notifications, stamps `push_sent_at`,
  and deletes subscriptions the push service reports gone. Verified with
  `deno check`, a local serve run (200, send attempted, stamp written),
  and pgTAP. Note: web-push v4's ESM entry crashed the Edge Runtime
  isolate (502); 3.6.7 (CJS) works in the runtime — pinned deliberately.
- Deployed: migration 027 applied to production via `db push --remote`,
  VAPID secrets set, function deployed as v10 (ACTIVE, `verify_jwt`).
  Remaining for the user: add `VITE_VAPID_PUBLIC_KEY` (public key only) to
  Vercel env for Production/Preview and redeploy, then enable notifications
  in Settings on a real device to confirm delivery end-to-end.

## Security re-audit (Supabase advisors + headers)

Production advisors before fixes: 34× `auth_rls_initplan`, 7×
`authenticated_security_definer_function_executable`, `extension_in_public`
(pg_net), `auth_leaked_password_protection`, 2× `multiple_permissive_policies`,
1× `duplicate_index` — all WARN, no ERRORs.

Fixed and applied to production:

- Migration 029 (via `db push --remote`): all 34 policies rewritten to
  `(select auth.uid())` initplan form and the duplicate
  `idx_task_shares_shared_with` index dropped. Remote advisors afterwards:
  initplan 34 → 0, duplicate gone. Semantics pinned by the full pgTAP
  suite (101 tests incl. new `security_policies.sql`).
- Auth redirect config (via `config pull` → edit → `config push`, exactly
  2 properties changed): `site_url` was still `http://localhost:3000` with
  an empty redirect allowlist — password-reset/confirmation emails would
  have bounced. Now the production origin + `/reset-password` allowlist.
- App password minimum aligned to 10 (`passwordPolicy.ts`, shared by
  signup/reset) matching the server value to set in the dashboard.
- `vercel.json` response headers: `nosniff`, `Referrer-Policy`,
  `X-Frame-Options: DENY`, `Permissions-Policy`, `/sw.js` revalidation,
  immutable hashed assets. (No CSP: a correct policy needs per-build
  hashes for the inline theme script and the API/font origins; revisit
  if the inline script is externalized.)

Accepted by design (not changed):

- SECURITY DEFINER RPCs callable by `authenticated` (7): the app's own
  sharing/overview/access and user-scoped reminder RPCs. Each re-checks
  `auth.uid()`/ownership internally and is covered by pgTAP; revoking
  EXECUTE would break sharing. The cross-tenant scheduler RPC remains
  revoked from both anon and authenticated (advisor-verified absence).
- `pg_net` in `public`: the scheduler (`invoke_reminder_processor`)
  calls `net.http_post`; moving the extension risks the reminder
  pipeline for a schema-location WARN.
- Multiple permissive policies on `tasks` (own + shared): merging into
  one OR policy is possible but risks sharing semantics for a
  performance-only gain at current scale.
- `npm audit`: 4 moderate remaining, all `glob`/`minimatch` via build-time
  `workbox-build` (no fixed release; nothing ships to browsers).

Still manual (Management-API-only, not in CLI config schema): enable
leaked-password protection and set `password_min_length = 10` in the
dashboard under Authentication → Providers → Email. The advisors
`auth_leaked_password_protection` WARN clears once done.

## Error tracking (Sentry, opt-in)

- Frontend: `src/utils/sentry.ts` lazy-loads `@sentry/react` only when
  `VITE_SENTRY_DSN` is present at build time (errors only, no tracing);
  `ErrorBoundary` reports caught render errors through it. With no DSN
  the import branch is eliminated at build time — verified: no Sentry
  chunk in `dist` when unconfigured.
- Edge Function: pure envelope module
  (`supabase/functions/process-reminders/sentry.ts`, Vitest-covered)
  posts to the Sentry ingest API from the RPC-failure, push-fan-out, and
  unhandled-error paths when the `SENTRY_DSN` secret is set; every
  failure resolves to a no-op log line, never a failed tick.
- To activate: create a Sentry project, set `VITE_SENTRY_DSN` in Vercel
  (Production/Preview) and `SENTRY_DSN` via `supabase secrets set`, then
  redeploy. DSNs are project identifiers, not credentials.

## Email reminders (opt-in, provider-gated)

- Migration 030: `profiles.email_notifications` (default false) with the
  explicit column UPDATE grant this schema requires — without it the
  preference write fails 403 through PostgREST (same class as the
  skip_generates_next grant in 028). pgTAP suite: 3 assertions.
- Frontend: Settings → Notifications gains an Email reminders toggle,
  persisted through profileService/useAuth exactly like timezone, so the
  in-memory profile and the database cannot disagree.
- Edge: `email.ts` builds an escaped per-user digest (subject, HTML,
  text) and posts to Resend with an injected fetch — 8 Vitest assertions.
  `fanOutPush` now runs both channels off one fresh-notification select:
  push (if VAPID configured) and email digests to opted-in profiles (if
  RESEND_API_KEY/RESEND_FROM configured), then stamps once. Verified in
  the real Edge Runtime locally: 200, digest attempted against Resend
  with a fake key (rejected + logged, tick unaffected), stamp written.
- Activation requires the project owner to provision Resend (API key +
  verified sending domain) and set the two Edge Function secrets, then
  deploy the function after applying migration 030 to production.

## Upgrade programme status

All planned phases are committed on `chore/upgrade-phase-1` (one commit per
phase, plus a test-timeout fix): Phase 1 (within-major updates), Phase 2
(Vite 8 / Vitest 5 / ESLint 10 / PWA 2, Node 22 CI), Phase 3a (React 19,
lucide 1.x), Phase 3b (Tailwind 4), and Phase 4 (Edge Function pin, CLI
3.5.0). The updated Edge Function is deployed to production. Deliberately
held: `@types/node` 22 (matches the CI Node 22 line). TypeScript itself is
on 7.0.2 via the side-by-side TS 6 API arrangement described above. All of
the above has since merged to `main` with CI green, and the health monitor
has been re-enabled with a successful manual run. Remaining manual steps:
add `VITE_VAPID_PUBLIC_KEY` in Vercel and enable browser notifications on
a real device (see Web Push section above).
