import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSessionToken, readSessionToken, SESSION_TTL_SECONDS } from "./session";

const previous = process.env.AUTH_SECRET;
beforeEach(() => { process.env.AUTH_SECRET = "s".repeat(48); });
afterEach(() => { if (previous === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = previous; });

describe("session tokens", () => {
  it("round-trips the user id while the token is fresh", () => {
    const now = Date.now();
    expect(readSessionToken(createSessionToken("user-1", now), now)).toBe("user-1");
  });

  it("rejects an expired token", () => {
    const now = Date.now();
    const token = createSessionToken("user-1", now);
    expect(readSessionToken(token, now + (SESSION_TTL_SECONDS + 1) * 1000)).toBeNull();
  });

  it("rejects a tampered payload or a token signed with another secret", () => {
    const token = createSessionToken("user-1");
    const [, signature] = token.split(".");
    const forged = `${Buffer.from(JSON.stringify({ uid: "admin", exp: 9_999_999_999 })).toString("base64url")}.${signature}`;
    expect(readSessionToken(forged)).toBeNull();
    process.env.AUTH_SECRET = "t".repeat(48);
    expect(readSessionToken(token)).toBeNull();
  });

  it("rejects malformed values and a missing secret", () => {
    expect(readSessionToken(undefined)).toBeNull();
    expect(readSessionToken("garbage")).toBeNull();
    expect(readSessionToken("a.b.c")).toBeNull();
    const token = createSessionToken("user-1");
    process.env.AUTH_SECRET = "short";
    expect(readSessionToken(token)).toBeNull();
  });
});
