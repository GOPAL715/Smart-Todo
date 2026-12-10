/*
 * Email digest construction + Resend delivery for reminder fan-out.
 *
 * Kept in its own module (like cors.ts/sentry.ts) so the content logic is
 * unit-testable under Node/Vitest with an injected fetch: index.ts is
 * Deno-only and cannot be imported by the test runner.
 *
 * Delivery is best-effort: sendReminderDigest resolves false on any
 * failure and never throws, so an email outage cannot fail a tick whose
 * in-app notifications already committed.
 */

export interface ReminderEmailItem {
  title: string;
  message: string;
}

const RESEND_URL = "https://api.resend.com/emails";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

export function buildReminderEmail(items: ReminderEmailItem[]): {
  subject: string;
  html: string;
  text: string;
} {
  const subject =
    items.length === 1
      ? `Reminder: ${truncate(items[0].title, 80)}`
      : `${items.length} task reminders`;

  const text = [
    "Smart Todo reminders",
    "",
    ...items.map((item) => `${item.title}\n${item.message}`),
    "",
    "Open Smart Todo to see your tasks.",
  ].join("\n\n");

  const listItems = items
    .map(
      (item) =>
        `<li style="margin:0 0 12px 0"><span style="font-weight:600;color:#0f172a">${escapeHtml(item.title)}</span><br><span style="color:#475569">${escapeHtml(item.message)}</span></li>`,
    )
    .join("");

  const html =
    `<div style="background:#f8fafc;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif">` +
    `<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;max-width:560px;margin:0 auto">` +
    `<h1 style="font-size:18px;margin:0 0 16px 0;color:#0f172a">Smart Todo reminders</h1>` +
    `<ul style="margin:0;padding-left:20px">${listItems}</ul>` +
    `<p style="color:#64748b;font-size:13px;margin:16px 0 0 0">Open Smart Todo to see your tasks.</p>` +
    `</div></div>`;

  return { subject, html, text };
}

export interface SendReminderDigestArgs {
  apiKey: string;
  from: string;
  to: string;
  items: ReminderEmailItem[];
  fetchFn?: typeof fetch;
}

/**
 * Sends one digest email via Resend. Resolves true only on a 2xx from the
 * provider; false on any failure (including a throwing fetch) — never rejects.
 */
export async function sendReminderDigest(args: SendReminderDigestArgs): Promise<boolean> {
  if (!args.apiKey || !args.from || !args.to || args.items.length === 0) {
    return false;
  }
  const { subject, html, text } = buildReminderEmail(args.items);
  const fetchFn = args.fetchFn ?? fetch;
  try {
    const response = await fetchFn(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${args.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: args.from,
        to: [args.to],
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
