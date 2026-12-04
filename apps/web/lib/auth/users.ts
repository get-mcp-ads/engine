import { count, eq, sql } from "drizzle-orm";
import { localUsers, type LocalUser } from "@get-mcp-ads/db/local-auth";
import { db } from "@/lib/db";
import { firstRow } from "@/lib/rows";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function findLocalUserById(id: string): Promise<LocalUser | null> {
  if (!UUID.test(id)) return null;
  const [row] = await db().select().from(localUsers).where(eq(localUsers.id, id)).limit(1);
  return row ?? null;
}

export async function findLocalUserByEmail(email: string): Promise<LocalUser | null> {
  const [row] = await db().select().from(localUsers).where(eq(localUsers.email, normalizeEmail(email))).limit(1);
  return row ?? null;
}

export async function hasLocalUsers(): Promise<boolean> {
  const [row] = await db().select({ n: count() }).from(localUsers);
  return Number(row?.n ?? 0) > 0;
}

export function registrationEnabled(): boolean {
  return process.env.ALLOW_REGISTRATION === "true";
}

export async function createLocalUser(
  input: { email: string; name: string | null; passwordHash: string },
  options: { onlyIfFirst: boolean },
): Promise<{ id: string } | null> {
  const email = normalizeEmail(input.email);
  const rows = options.onlyIfFirst
    ? await db().execute(sql`
        INSERT INTO local_users (email, name, password_hash)
        SELECT ${email}, ${input.name}, ${input.passwordHash}
        WHERE NOT EXISTS (SELECT 1 FROM local_users)
        ON CONFLICT (email) DO NOTHING
        RETURNING id
      `)
    : await db().execute(sql`
        INSERT INTO local_users (email, name, password_hash)
        VALUES (${email}, ${input.name}, ${input.passwordHash})
        ON CONFLICT (email) DO NOTHING
        RETURNING id
      `);
  const row = firstRow(rows as never) as { id: string } | undefined;
  return row ? { id: row.id } : null;
}
