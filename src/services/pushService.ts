import { supabase } from "@/services/supabase";
import { getServiceErrorMessage } from "@/utils/serviceErrors";

/*
 * Browser Web Push subscription management.
 *
 * The subscription row is the only state: `push_subscriptions` in the
 * database (RLS: owner-scoped), written after the browser grants permission
 * and hands us an endpoint + keys. The process-reminders Edge Function
 * reads those rows (service role) and sends VAPID-signed pushes; this
 * module never sees any signing material.
 *
 * The VAPID *public* key is not a secret and arrives via
 * VITE_VAPID_PUBLIC_KEY at build time. Without it (or without PushManager
 * support) every entry point reports "unavailable" instead of throwing, so
 * Settings can render an honest explanation.
 */

export type PushResult = { ok: true } | { ok: false; error: string };

const PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? "").trim();

export function isPushConfigured(): boolean {
  return PUBLIC_KEY.length > 0;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** base64url (VAPID key format) -> bytes, for `applicationServerKey`. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

/**
 * The registration the app installed via virtual:pwa-register, or null if
 * no service worker becomes ready promptly (dev server, unsupported
 * browser). `navigator.serviceWorker.ready` never resolves when no worker
 * is registered, hence the timeout race.
 */
async function getPushRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  const timeout = new Promise<null>((resolve) =>
    setTimeout(() => resolve(null), 4000),
  );
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  const registration = await getPushRegistration();
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

export async function subscribeToPush(userId: string): Promise<PushResult> {
  if (!isPushConfigured()) {
    return {
      ok: false,
      error: "Browser notifications are not configured for this deployment yet.",
    };
  }
  if (!isPushSupported()) {
    return {
      ok: false,
      error: "This browser does not support push notifications.",
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return {
      ok: false,
      error: "Notification permission was denied. Allow notifications for this site in your browser settings, then try again.",
    };
  }

  const registration = await getPushRegistration();
  if (!registration) {
    return {
      ok: false,
      error: "The app service worker is not ready yet. Reload the page and try again.",
    };
  }

  try {
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(PUBLIC_KEY),
    });
    const keys = subscription.toJSON().keys;
    if (!keys?.p256dh || !keys.auth) {
      return {
        ok: false,
        error: "The browser did not return a usable push subscription. Please try again.",
      };
    }

    const { error } = await supabase.from("push_subscriptions").upsert(
      {
        user_id: userId,
        endpoint: subscription.endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        user_agent: navigator.userAgent,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,endpoint" },
    );
    if (error) return { ok: false, error: getServiceErrorMessage(error) };
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: "We couldn't enable browser notifications. Please try again.",
    };
  }
}

export async function unsubscribeFromPush(userId: string): Promise<PushResult> {
  const subscription = await getExistingPushSubscription().catch(() => null);

  try {
    if (subscription) {
      await subscription.unsubscribe();
      const { error } = await supabase
        .from("push_subscriptions")
        .delete()
        .eq("user_id", userId)
        .eq("endpoint", subscription.endpoint);
      if (error) return { ok: false, error: getServiceErrorMessage(error) };
    } else {
      // No local subscription (e.g. browser data was cleared): remove any
      // orphaned rows for this account so the sender stops trying them.
      const { error } = await supabase
        .from("push_subscriptions")
        .delete()
        .eq("user_id", userId);
      if (error) return { ok: false, error: getServiceErrorMessage(error) };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: "We couldn't turn off browser notifications. Please try again.",
    };
  }
}
