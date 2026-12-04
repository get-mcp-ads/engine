import { z } from "zod";

export const contactMember = z
  .object({
    email: z.string().trim().min(3).max(320).optional().describe("Email address of a person who gave consent; hashed with SHA-256 by the server before upload."),
    phone: z.string().trim().min(6).max(32).optional().describe("Phone number in international format with its country code, e.g. +33612345678; hashed by the server before upload."),
  })
  .strict()
  .refine((m) => m.email !== undefined || m.phone !== undefined, "Each member needs an email or a phone.");
export type ContactMember = z.infer<typeof contactMember>;

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
}

export function normalizeEmail(raw: string, gmailCanonical = false): string {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1 || /\s/.test(email) || !email.slice(at + 1).includes("."))
    throw new Error("An email is not a valid address. Nothing was uploaded.");
  const [local, domain] = [email.slice(0, at), email.slice(at + 1)];
  if (gmailCanonical && (domain === "gmail.com" || domain === "googlemail.com"))
    return `${local.split("+")[0].replace(/\./g, "")}@${domain}`;
  return email;
}

export function e164(raw: string): string {
  const compact = raw.trim().replace(/[\s().\-]/g, "").replace(/^00/, "+");
  if (!/^\+[1-9]\d{7,14}$/.test(compact))
    throw new Error("A phone number is not in international format with its country code (for example +33612345678). Nothing was uploaded.");
  return compact;
}
