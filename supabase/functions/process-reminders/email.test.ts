import { describe, expect, it, vi } from "vitest";
import { buildReminderEmail, escapeHtml, sendReminderDigest } from "./email";

/*
 * The Edge Function itself is Deno-only (see cors.ts), so the email
 * contract is pinned here at the pure-module level: escaping (titles and
 * messages are user-controlled), subject formation, and the never-throw
 * Resend delivery behavior.
 */

describe("escapeHtml", () => {
  it("escapes markup-significant characters", () => {
    expect(escapeHtml(`<script>alert("x")&'y'</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&amp;&#39;y&#39;&lt;/script&gt;",
    );
  });
});

describe("buildReminderEmail", () => {
  it("uses the task title as the subject for a single reminder", () => {
    const email = buildReminderEmail([{ title: "Call Rahul", message: "Starts in 10 minutes" }]);
    expect(email.subject).toBe("Reminder: Call Rahul");
    expect(email.text).toContain("Call Rahul");
    expect(email.text).toContain("Starts in 10 minutes");
    expect(email.html).toContain("Call Rahul");
  });

  it("summarizes multiple reminders in the subject", () => {
    const email = buildReminderEmail([
      { title: "A", message: "a" },
      { title: "B", message: "b" },
      { title: "C", message: "c" },
    ]);
    expect(email.subject).toBe("3 task reminders");
  });

  it("truncates an over-long title in the subject", () => {
    const long = "x".repeat(200);
    const email = buildReminderEmail([{ title: long, message: "m" }]);
    expect(email.subject.length).toBeLessThanOrEqual("Reminder: ".length + 80);
    expect(email.subject.endsWith("…")).toBe(true);
  });

  it("escapes user-controlled titles and messages in the HTML body", () => {
    const email = buildReminderEmail([
      { title: "<img src=x onerror=alert(1)>", message: "<b>hi</b>" },
    ]);
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).not.toContain("<b>hi</b>");
    expect(email.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    // The plain-text part legitimately carries the raw strings.
    expect(email.text).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("sendReminderDigest", () => {
  const items = [{ title: "Call Rahul", message: "Starts in 10 minutes" }];

  it("posts to Resend with bearer auth and returns true on 2xx", async () => {
    const fetchFn = vi.fn(async () => ({ ok: true }));
    const ok = await sendReminderDigest({
      apiKey: "re_test_key",
      from: "Smart Todo <reminders@example.com>",
      to: "user@example.com",
      items,
      fetchFn: fetchFn as never,
    });
    expect(ok).toBe(true);

    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      { method: string; headers: Record<string, string>; body: string },
    ];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer re_test_key");
    const body = JSON.parse(init.body) as {
      from: string;
      to: string[];
      subject: string;
      html: string;
      text: string;
    };
    expect(body.from).toBe("Smart Todo <reminders@example.com>");
    expect(body.to).toEqual(["user@example.com"]);
    expect(body.subject).toBe("Reminder: Call Rahul");
    expect(body.html).toContain("Call Rahul");
    expect(body.text).toContain("Starts in 10 minutes");
  });

  it("returns false without calling fetch when delivery is unconfigured", async () => {
    const fetchFn = vi.fn(async () => ({ ok: true }));
    await expect(
      sendReminderDigest({ apiKey: "", from: "f@example.com", to: "u@example.com", items, fetchFn: fetchFn as never }),
    ).resolves.toBe(false);
    await expect(
      sendReminderDigest({ apiKey: "k", from: "f@example.com", to: "u@example.com", items: [], fetchFn: fetchFn as never }),
    ).resolves.toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("swallows network failures and non-2xx responses", async () => {
    const throwing = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(
      sendReminderDigest({ apiKey: "k", from: "f@example.com", to: "u@example.com", items, fetchFn: throwing as never }),
    ).resolves.toBe(false);

    const rejecting = vi.fn(async () => ({ ok: false }));
    await expect(
      sendReminderDigest({ apiKey: "k", from: "f@example.com", to: "u@example.com", items, fetchFn: rejecting as never }),
    ).resolves.toBe(false);
  });
});
