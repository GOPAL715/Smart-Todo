import { describe, expect, it } from "vitest";
import {
  isPushConfigured,
  isPushSupported,
  urlBase64ToUint8Array,
} from "./pushService";

describe("urlBase64ToUint8Array", () => {
  it("decodes an unpadded base64url string", () => {
    expect([...urlBase64ToUint8Array("AQID")]).toEqual([1, 2, 3]);
  });

  it("adds the padding base64url omits", () => {
    // "AQI" is 1,2 with missing padding; "AQQ" style lengths exercise the
    // modulo-4 paths for both short remainders.
    expect([...urlBase64ToUint8Array("AQI")]).toEqual([1, 2]);
    expect([...urlBase64ToUint8Array("AQ")]).toEqual([1]);
  });

  it("translates url-safe - and _ to + and /", () => {
    // Bytes [251, 255] encode to "+/8=" in standard base64, "-_8" in base64url.
    expect([...urlBase64ToUint8Array("-_8")]).toEqual([251, 255]);
  });

  it("round-trips a 65-byte uncompressed P-256 public key shape", () => {
    // 0x04 || 64 bytes — the VAPID public key format browsers expect back.
    const bytes = new Uint8Array(65);
    bytes[0] = 4;
    for (let i = 1; i < bytes.length; i++) bytes[i] = i;
    const encoded = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect([...urlBase64ToUint8Array(encoded)]).toEqual([...bytes]);
  });
});

describe("push capability detection", () => {
  it("reports unsupported outside a browser PushManager environment", () => {
    // Vitest runs in Node: no PushManager/Notification globals.
    expect(isPushSupported()).toBe(false);
  });

  it("reports unconfigured when no VAPID public key is baked in", () => {
    // The test environment sets no VITE_VAPID_PUBLIC_KEY.
    expect(isPushConfigured()).toBe(false);
  });
});
