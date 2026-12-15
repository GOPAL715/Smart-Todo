import { defineConfig, devices } from "@playwright/test";

/*
 * End-to-end smoke suite against a disposable local Supabase stack.
 *
 * The app under test is the production build (preview server), pointed at
 * the same local stack CI starts for the pgTAP job — no hosted project is
 * ever touched. The anon key comes from `supabase status -o env`, exported
 * into the environment by the caller (see the e2e CI job / RUNBOOK); it is
 * the well-known local-demo key, never a real credential.
 *
 * Workers are pinned to 1: every test signs up its own throwaway user, and
 * serial execution keeps local runs deterministic on loaded machines.
 */
// Fallback only for local runs: must match `api.port` in
// supabase/config.toml (24321 — kept below the ephemeral range; see the
// comment there). CI always sets E2E_SUPABASE_URL from `supabase status`.
const supabaseUrl = process.env.E2E_SUPABASE_URL ?? "http://127.0.0.1:24321";
const supabaseAnonKey = process.env.E2E_SUPABASE_ANON_KEY ?? "";

export default defineConfig({
  testDir: "./e2e",
  // *.e2e.ts (not *.spec.ts) so Vitest's default include pattern never
  // tries to collect Playwright suites as unit tests.
  testMatch: "**/*.e2e.ts",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "npm run build && npm run preview -- --port 4173 --host 127.0.0.1",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    env: {
      VITE_SUPABASE_URL: supabaseUrl,
      VITE_SUPABASE_ANON_KEY: supabaseAnonKey,
    },
  },
});
