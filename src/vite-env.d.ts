/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  /** VAPID public key (not a secret) enabling Web Push subscription. */
  readonly VITE_VAPID_PUBLIC_KEY?: string;
  /** Sentry DSN (project identifier, not a credential); unset = reporting off. */
  readonly VITE_SENTRY_DSN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
