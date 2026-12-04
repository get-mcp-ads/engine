import { createHash } from "node:crypto";
import { z } from "zod";
import { e164, normalizeEmail } from "./audience-hash";

export const sha256Hex = z
  .string()
  .regex(/^[a-f0-9]{64}$/, "Use the lowercase SHA-256 hexadecimal digest, never the raw identifier.");

export type HashedMember = { emailSha256?: string; phoneSha256?: string };

export function hashedMembers(phoneRule: string, max: number) {
  return z
    .array(
      z
        .object({
          email: z.string().trim().min(3).max(320).optional().describe("Email address; the server normalizes and hashes it with SHA-256 before upload."),
          phone: z.string().trim().min(6).max(32).optional().describe("Phone number in international format, e.g. +33612345678; the server normalizes and hashes it."),
          emailSha256: sha256Hex.optional().describe("Or the SHA-256 of the email address, trimmed and lowercased before hashing."),
          phoneSha256: sha256Hex.optional().describe(`Or the SHA-256 of the phone number, ${phoneRule} before hashing.`),
        })
        .strict()
        .refine((m) => [m.email, m.phone, m.emailSha256, m.phoneSha256].some((v) => v !== undefined), "Each person needs an email or a phone.")
        .refine((m) => !(m.email && m.emailSha256) && !(m.phone && m.phoneSha256), "Give an email or its digest, a phone or its digest, not both."),
    )
    .min(1)
    .max(max)
    .describe("People of the list, one entry each: plain emails and phones, hashed by the server, or digests you computed. Raw values are never sent, returned or logged. Previews count them without showing a digest.");
}

const hex = (value: string) => createHash("sha256").update(value).digest("hex");

export function toDigests(members: Record<string, string | undefined>[], phone: "e164" | "digits"): HashedMember[] {
  return members.map((m) => ({
    ...(m.emailSha256 ? { emailSha256: m.emailSha256 } : m.email ? { emailSha256: hex(normalizeEmail(m.email)) } : {}),
    ...(m.phoneSha256 ? { phoneSha256: m.phoneSha256 } : m.phone ? { phoneSha256: hex(phone === "e164" ? e164(m.phone) : e164(m.phone).slice(1)) } : {}),
  }));
}

export function memberCounts(members: HashedMember[]) {
  return {
    members: members.length,
    emails: members.filter((m) => m.emailSha256).length,
    phones: members.filter((m) => m.phoneSha256).length,
  };
}
