import { describe, expect, it } from "vitest";
import { captureException, initSentryIfConfigured } from "./sentry";

/*
 * The test environment sets no VITE_SENTRY_DSN, so initialization must be a
 * no-op and capture must be safe to call unconditionally (ErrorBoundary
 * calls it on every caught error, configured or not).
 */
describe("sentry opt-in behavior", () => {
  it("init is a safe no-op without a DSN", () => {
    expect(() => initSentryIfConfigured()).not.toThrow();
    expect(() => initSentryIfConfigured()).not.toThrow();
  });

  it("captureException never throws when unconfigured", () => {
    expect(() => captureException(new Error("boom"))).not.toThrow();
    expect(() => captureException("string error", { componentStack: "x" })).not.toThrow();
    expect(() => captureException(undefined)).not.toThrow();
  });
});
