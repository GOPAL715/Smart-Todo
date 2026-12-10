import { describe, expect, it, vi } from "vitest";
import { buildSentryEnvelope, parseSentryDsn, reportToSentry } from "./sentry";

/*
 * The Edge Function itself is Deno-only (see cors.ts), so the reporting
 * contract is pinned here at the pure-module level: DSN parsing, envelope
 * shape, and the never-throw delivery behavior.
 */

const DSN = "https://abc123publickey@o123.ingest.sentry.io/4567890";

describe("parseSentryDsn", () => {
  it("parses a standard DSN", () => {
    expect(parseSentryDsn(DSN)).toEqual({
      publicKey: "abc123publickey",
      host: "o123.ingest.sentry.io",
      projectId: "4567890",
      protocol: "https:",
    });
  });

  it("rejects empty, malformed, and partial DSNs", () => {
    expect(parseSentryDsn("")).toBeNull();
    expect(parseSentryDsn("not-a-url")).toBeNull();
    expect(parseSentryDsn("https://key@host.example/")).toBeNull();
    expect(parseSentryDsn("https://host.example/123")).toBeNull();
  });
});

describe("buildSentryEnvelope", () => {
  it("produces header, item header, and payload with correct byte length", () => {
    const dsn = parseSentryDsn(DSN)!;
    const envelope = buildSentryEnvelope(
      dsn,
      { message: "rpc failed: boom", context: "rpc" },
      "12345678-1234-1234-1234-123456789abc",
    );
    const [headerLine, itemLine, payloadLine] = envelope.split("\n");

    const header = JSON.parse(headerLine) as { event_id: string; dsn: string };
    expect(header.event_id).toBe("12345678123412341234123456789abc");
    expect(header.dsn).toBe(DSN);

    const item = JSON.parse(itemLine) as { type: string; length: number };
    expect(item.type).toBe("event");
    expect(item.length).toBe(new TextEncoder().encode(payloadLine).length);

    const payload = JSON.parse(payloadLine) as {
      level: string;
      logger: string;
      exception: { values: Array<{ type: string; value: string }> };
      tags: Record<string, string>;
    };
    expect(payload.level).toBe("error");
    expect(payload.logger).toBe("process-reminders");
    expect(payload.exception.values[0]).toEqual({ type: "Error", value: "rpc failed: boom" });
    expect(payload.tags).toEqual({ context: "rpc" });
  });
});

describe("reportToSentry", () => {
  it("is a no-op without a DSN", async () => {
    const fetchFn = vi.fn(async () => ({ ok: true }));
    await expect(reportToSentry(undefined, "boom", undefined, fetchFn as never)).resolves.toBe(false);
    await expect(reportToSentry("", "boom", undefined, fetchFn as never)).resolves.toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("posts the envelope to the ingest endpoint with the public key header", async () => {
    const fetchFn = vi.fn(async () => ({ ok: true }));
    const ok = await reportToSentry(DSN, "boom", "unhandled", fetchFn as never);
    expect(ok).toBe(true);

    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      { method: string; headers: Record<string, string>; body: string },
    ];
    expect(url).toBe("https://o123.ingest.sentry.io/api/4567890/envelope/");
    expect(init.method).toBe("POST");
    expect(init.headers["X-Sentry-Auth"]).toContain("sentry_key=abc123publickey");
    expect(init.body).toContain("boom");
  });

  it("swallows network failures and non-2xx responses", async () => {
    const throwing = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(reportToSentry(DSN, "boom", undefined, throwing as never)).resolves.toBe(false);

    const rejecting = vi.fn(async () => ({ ok: false }));
    await expect(reportToSentry(DSN, "boom", undefined, rejecting as never)).resolves.toBe(false);
  });
});
