/*
 * Opt-in Sentry error reporting for the browser app.
 *
 * Inert unless VITE_SENTRY_DSN is set at build time: the SDK is loaded via
 * dynamic import only on that path, so deployments without a DSN pay no
 * bundle or runtime cost. Initialization failures are swallowed — error
 * reporting must never break app startup. No tracing is enabled (errors
 * only) and IP addresses / user data are not collected by default.
 */

type SentryReactModule = typeof import("@sentry/react");

let sentryClient: SentryReactModule | null = null;
let initStarted = false;

export function initSentryIfConfigured(): void {
  const dsn = (import.meta.env.VITE_SENTRY_DSN ?? "").trim();
  if (!dsn || initStarted) return;
  initStarted = true;

  void import("@sentry/react")
    .then((mod) => {
      sentryClient = mod;
      mod.init({
        dsn,
        environment: import.meta.env.MODE,
        tracesSampleRate: 0,
      });
    })
    .catch(() => {
      // Monitoring must never break the app; stay silent and unmonitored.
    });
}

/** No-op until the SDK has loaded; never throws into caller code. */
export function captureException(
  error: unknown,
  context?: Record<string, unknown>,
): void {
  try {
    sentryClient?.captureException(error, context ? { extra: context } : undefined);
  } catch {
    // Reporting must never mask the original error path.
  }
}
