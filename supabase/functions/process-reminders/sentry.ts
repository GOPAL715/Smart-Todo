/*
 * Minimal Sentry reporting for the process-reminders Edge Function.
 *
 * Kept in its own module (like cors.ts) so the envelope construction is
 * unit-testable under Node/Vitest: index.ts is Deno-only (`npm:` imports,
 * Deno.serve at module scope) and cannot be imported by the test runner.
 *
 * Reporting is opt-in via the SENTRY_DSN secret and strictly best-effort:
 * every failure path here resolves to `false` instead of throwing, so a
 * Sentry outage or a malformed DSN can never fail a reminder tick. The
 * in-app notification remains the durable record regardless.
 */

export interface SentryDsn {
  publicKey: string;
  host: string;
  projectId: string;
  protocol: string;
}

/** Parses a Sentry DSN (`{protocol}//{key}@{host}/{projectId}`); null if malformed. */
export function parseSentryDsn(dsn: string): SentryDsn | null {
  let url: URL;
  try {
    url = new URL(dsn.trim());
  } catch {
    return null;
  }
  const projectId = url.pathname.split("/").filter(Boolean).pop();
  if (!url.username || !projectId) return null;
  return {
    publicKey: url.username,
    host: url.host,
    projectId,
    protocol: url.protocol,
  };
}

export interface SentryEventInput {
  message: string;
  context?: string;
}

/**
 * Builds a single-event Sentry envelope (header, item header, payload).
 * `eventId` is injectable for deterministic tests.
 */
export function buildSentryEnvelope(
  dsn: SentryDsn,
  event: SentryEventInput,
  eventId: string = crypto.randomUUID(),
): string {
  const cleanId = eventId.replaceAll("-", "");
  const payload = {
    event_id: cleanId,
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    logger: "process-reminders",
    exception: {
      values: [{ type: "Error", value: event.message }],
    },
    tags: event.context ? { context: event.context } : {},
  };
  const payloadJson = JSON.stringify(payload);
  const header = JSON.stringify({
    event_id: cleanId,
    dsn: `${dsn.protocol}//${dsn.publicKey}@${dsn.host}/${dsn.projectId}`,
  });
  const itemHeader = JSON.stringify({
    type: "event",
    length: new TextEncoder().encode(payloadJson).length,
  });
  return `${header}\n${itemHeader}\n${payloadJson}\n`;
}

/**
 * Sends one error event. Resolves true only when Sentry accepts it (2xx);
 * resolves false for missing/malformed DSN, network failure, or non-2xx —
 * never rejects, by design (see module header).
 */
export async function reportToSentry(
  dsnValue: string | undefined,
  message: string,
  context?: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  if (!dsnValue) return false;
  const dsn = parseSentryDsn(dsnValue);
  if (!dsn) return false;

  try {
    const response = await fetchFn(
      `${dsn.protocol}//${dsn.host}/api/${dsn.projectId}/envelope/`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-sentry-envelope",
          "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}`,
        },
        body: buildSentryEnvelope(dsn, { message, ...(context ? { context } : {}) }),
        signal: AbortSignal.timeout(3000),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}
