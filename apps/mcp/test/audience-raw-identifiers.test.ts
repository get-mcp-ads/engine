import { describe, expect, it } from "vitest";
import { hashedMembers, toDigests } from "../src/audience-members";

describe("customer lists from plain emails and phones", () => {
  it("hashes plain values on the server, with each platform's phone rule, and keeps given digests", () => {
    expect(toDigests([{ email: " Test1@Example.com " }], "e164")).toEqual([{ emailSha256: "9b431636bd164765d63c573c346708846af4f68fe3701a77a3bdd7e7e5166254" }]);
    expect(toDigests([{ phone: "+33 6 12 34 56 78" }], "e164")).toEqual([{ phoneSha256: "42d573cfc315801d4cd8eddd5416b416a0bf298b9b9e12d6b07442c91db42bd8" }]);
    expect(toDigests([{ phone: "0033612345678" }], "digits")).toEqual([{ phoneSha256: "8a3e7886c9335e82e02299fa3e87b46e2de3b0c63d56003e30a5029394a47661" }]);
    expect(toDigests([{ emailSha256: "a".repeat(64) }], "e164")).toEqual([{ emailSha256: "a".repeat(64) }]);
  });
  it("refuses a local phone number and a value given twice", () => {
    expect(() => toDigests([{ phone: "0612345678" }], "e164")).toThrow(/international format/);
    expect(hashedMembers("x", 10).safeParse([{ email: "a@b.co", emailSha256: "a".repeat(64) }]).success).toBe(false);
    expect(hashedMembers("x", 10).safeParse([{ email: "a@b.co" }]).success).toBe(true);
  });
});
