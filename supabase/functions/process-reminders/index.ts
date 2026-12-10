import { createClient } from "npm:@supabase/supabase-js@2.120.0";
// web-push 3.6.7 (CJS default export) loads in the Edge Runtime's Node
// compat layer; v4's ESM entry crashed the isolate (502) in local serve.
import webPush from "npm:web-push@3.6.7";
import { corsHeadersFor, isAllowedOrigin } from "./cors.ts";
import { sendReminderDigest } from "./email.ts";
import { reportToSentry } from "./sentry.ts";

function jsonResponse(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(origin), "Content-Type": "application/json" },
  });
}

/**
 * Constant-time string comparison so no credential check leaks information
 * through response timing.
 */
function secureEquals(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

// Minimal structural view of the service-role client: this project has no
// generated Database types, and supabase-js 2.120 infers `never` rows for
// untyped clients, so the fan-out works against the query-builder shape.
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped client (above)
type PushFanoutClient = { from: (table: string) => any };

/**
 * Fan the notifications created by this tick out to delivery channels.
 *
 * Runs after `process_all_due_reminders()` has committed its in-app
 * notifications: select the rows created since the tick started that have
 * no stamp yet, deliver each channel that is configured, then stamp them.
 * Delivery is strictly best-effort — failures are logged and never fail
 * the request, because the in-app notification is already the durable
 * record. Channels: Web Push (VAPID env) and opt-in email digests
 * (Resend env, profiles.email_notifications = true). With neither
 * configured the fan-out is skipped entirely, so deploying this ahead of
 * key configuration is a no-op.
 */
async function fanOutPush(supabase: PushFanoutClient, sinceIso: string): Promise<void> {
  const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
  const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
  const vapidSubject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:smart-todo@example.invalid";
  const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  const resendFrom = Deno.env.get("RESEND_FROM") ?? "";
  const pushConfigured = Boolean(vapidPublicKey && vapidPrivateKey);
  const emailConfigured = Boolean(resendApiKey && resendFrom);
  if (!pushConfigured && !emailConfigured) {
    console.log("process-reminders: no push/email delivery configured; skipping fan-out");
    return;
  }

  const { data: fresh, error: freshError } = await supabase
    .from("notifications")
    .select("id,title,message,user_id,tasks(title)")
    .gte("created_at", sinceIso)
    .is("push_sent_at", null)
    .limit(500);
  if (freshError) {
    console.error("process-reminders: fan-out select failed:", freshError.message);
    return;
  }
  if (!fresh || fresh.length === 0) return;

  const userIds = [...new Set(fresh.map((n: { user_id: string }) => n.user_id))];

  if (pushConfigured) {
    webPush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

    const { data: subscriptions, error: subsError } = await supabase
      .from("push_subscriptions")
      .select("endpoint,p256dh,auth,user_id")
      .in("user_id", userIds);
    if (subsError) {
      console.error("process-reminders: push subscription lookup failed:", subsError.message);
    } else {
      const subsByUser = new Map<string, Array<{ endpoint: string; p256dh: string; auth: string }>>();
      for (const sub of subscriptions ?? []) {
        const list = subsByUser.get(sub.user_id) ?? [];
        list.push({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth });
        subsByUser.set(sub.user_id, list);
      }

      const stale: Array<{ endpoint: string; userId: string }> = [];
      for (const notification of fresh) {
        const payload = JSON.stringify({
          title: notification.tasks?.title || notification.title || "Smart Todo reminder",
          body: notification.message || "You have a task reminder.",
          url: "/app/dashboard",
          tag: `ntf-${notification.id}`,
        });
        for (const sub of subsByUser.get(notification.user_id) ?? []) {
          try {
            await webPush.sendNotification(sub, payload, { TTL: 3600 });
          } catch (err) {
            const statusCode = (err as { statusCode?: number }).statusCode;
            // Endpoint values are bearer-like; never log the full endpoint.
            console.error(
              `process-reminders: push send failed (status=${statusCode ?? "unknown"}, user=${notification.user_id})`,
            );
            if (statusCode === 404 || statusCode === 410) {
              stale.push({ endpoint: sub.endpoint, userId: notification.user_id });
            }
          }
        }
      }

      for (const row of stale) {
        await supabase
          .from("push_subscriptions")
          .delete()
          .eq("user_id", row.userId)
          .eq("endpoint", row.endpoint);
      }
    }
  }

  if (emailConfigured) {
    const { data: profiles, error: profilesError } = await supabase
      .from("profiles")
      .select("id,email")
      .in("id", userIds)
      .eq("email_notifications", true);
    if (profilesError) {
      console.error("process-reminders: email recipient lookup failed:", profilesError.message);
    } else {
      const byUser = new Map<string, Array<{ title: string; message: string }>>();
      for (const notification of fresh) {
        const list = byUser.get(notification.user_id) ?? [];
        list.push({
          title: notification.tasks?.title || notification.title || "Smart Todo reminder",
          message: notification.message || "You have a task reminder.",
        });
        byUser.set(notification.user_id, list);
      }
      for (const profile of profiles ?? []) {
        const items = byUser.get(profile.id) ?? [];
        if (items.length === 0 || !profile.email) continue;
        const ok = await sendReminderDigest({
          apiKey: resendApiKey,
          from: resendFrom,
          to: profile.email,
          items,
        });
        if (!ok) {
          console.error(`process-reminders: email digest send failed (user=${profile.id})`);
        }
      }
    }
  }

  const { error: stampError } = await supabase
    .from("notifications")
    .update({ push_sent_at: new Date().toISOString() })
    .in("id", fresh.map((n: { id: string }) => n.id));
  if (stampError) {
    console.error("process-reminders: fan-out stamp failed:", stampError.message);
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");

  /*
   * Preflight. A browser always sends `Origin`, so an OPTIONS request without a
   * verified origin is rejected rather than answered with a permissive policy.
   * The non-browser scheduler only ever issues POST and is unaffected.
   */
  if (req.method === "OPTIONS") {
    if (!isAllowedOrigin(origin)) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, { status: 204, headers: corsHeadersFor(origin) });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    if (!supabaseUrl || !serviceRoleKey) {
      console.error("process-reminders: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
      return jsonResponse({ error: "Internal error" }, 500, origin);
    }

    // This routine processes reminders for EVERY user and bypasses row level
    // security, so it is an operator-only entry point. Two callers are trusted:
    //   1. A holder of the service role key (manual / administrative invocation),
    //      proven by presenting that key as the bearer token.
    //   2. The in-database scheduler, which presents a dedicated token held in
    //      Vault. That token is generated inside the database and never reaches
    //      the browser.
    // A signed-in end user must not be able to drive cross-tenant writes and an
    // anonymous caller must not reach it at all. Platform JWT verification stays
    // enabled, so every request must also carry a valid project JWT.
    const authHeader = req.headers.get("Authorization") ?? "";
    const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
    const schedulerToken = (req.headers.get("X-Scheduler-Token") ?? "").trim();

    let authorized = false;

    if (bearerToken && secureEquals(bearerToken, serviceRoleKey)) {
      authorized = true;
    } else if (schedulerToken) {
      // The stored token is readable only with the service role key, so this
      // lookup is itself a privileged operation.
      const admin = createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: storedToken, error: tokenError } = await admin.rpc(
        "get_reminder_scheduler_token",
      );
      if (tokenError) {
        console.error("process-reminders: scheduler token lookup failed:", tokenError.message);
      } else if (typeof storedToken === "string" && storedToken.length > 0) {
        authorized = secureEquals(schedulerToken, storedToken);
      }
    }

    if (!authorized) {
      return jsonResponse({ error: "Unauthorized" }, 401, origin);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Captured before the RPC so the push fan-out below can find exactly
    // the notifications this tick created (2s of slack for clock skew).
    const tickStartedAt = new Date(Date.now() - 2000).toISOString();
    const { data, error } = await supabase.rpc("process_all_due_reminders");

    if (error) {
      // Log the detail server-side; never return backend error text to a caller.
      console.error("process-reminders: rpc failed:", error.message);
      await reportToSentry(Deno.env.get("SENTRY_DSN"), `process_all_due_reminders failed: ${error.message}`, "rpc");
      return jsonResponse({ error: "Internal error" }, 500, origin);
    }

    // Best-effort Web Push fan-out; never fail the tick over push delivery.
    try {
      await fanOutPush(supabase, tickStartedAt);
    } catch (err) {
      console.error("process-reminders: push fan-out failed:", err);
      await reportToSentry(
        Deno.env.get("SENTRY_DSN"),
        err instanceof Error ? err.message : String(err),
        "push-fanout",
      );
    }

    return jsonResponse(data, 200, origin);
  } catch (err) {
    console.error("process-reminders: unhandled error:", err);
    await reportToSentry(
      Deno.env.get("SENTRY_DSN"),
      err instanceof Error ? err.message : String(err),
      "unhandled",
    );
    return jsonResponse({ error: "Internal error" }, 500, origin);
  }
});
