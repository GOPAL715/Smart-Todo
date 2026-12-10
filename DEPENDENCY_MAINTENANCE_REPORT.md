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

The remaining findings all require Phase 2 majors and must not be "fixed" with
`npm audit fix --force` (it would downgrade `vite-plugin-pwa` to 1.1.0):

- `esbuild <=0.24.2` via `vite <=6.4.3` → fixed by Vite 8
- `tinypool` (critical) and `@vitest/mocker` via `vitest` → fixed by Vitest 5
- `glob` / `minimatch` via `workbox-build` (`vite-plugin-pwa`) → addressed in the Phase 2 PWA review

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

## Remaining phases

- **Phase 2 — toolchain majors:** Vite 8 + `@vitejs/plugin-react` 6,
  Vitest 5, `vite-plugin-pwa` 2, ESLint 10, `globals` 17,
  `eslint-plugin-react-hooks` 7. Requires Node `^20.19 || >=22.12` —
  bump CI from Node 20 to 22 LTS first. Hold TypeScript at 5.9 until
  `typescript-eslint` support for TypeScript 7 is verified.
- **Phase 3a — React 19:** `react`/`react-dom` 19, `@types/react(-dom)` 19,
  `lucide-react` 1.x. React Router v7 and TanStack Query v5 already support it.
- **Phase 3b — Tailwind 4:** CSS-first config (`@theme`, `@custom-variant`
  for `darkMode: 'class'`, `@tailwindcss/postcss`). Highest visual risk;
  staying on Tailwind 3.4.19 is also viable.
- **Phase 4 — backend:** bump the pinned `@supabase/supabase-js@2.57.4` in
  `supabase/functions/process-reminders/index.ts` to 2.120.0 to match the
  frontend, redeploy the Edge Function, and re-run pgTAP/health checks.
  No database migrations are required for npm upgrades.
