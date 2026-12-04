import { currentUser } from "@/lib/auth";
import { hasScope, type OidcIdentity } from "@get-mcp-ads/db/oauth";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { firstRow } from "./rows";

export async function consentIdentity(userId: string, scope: string): Promise<OidcIdentity | null> {
  if (!hasScope(scope, "openid")) return null;
  const user = await currentUser();
  if (!user) throw new Error("unauthenticated");
  const rows = await db().execute(sql`SELECT id FROM users WHERE id = ${userId} AND clerk_user_id = ${user.id} LIMIT 1`);
  if (!firstRow(rows as never)) throw new Error("identity_mismatch");
  const email = user.primaryEmailAddress;
  if (hasScope(scope, "email") && !email) throw new Error("primary_email_required");
  return { sub: userId, ...(hasScope(scope, "email") && email ? {
    email: email.emailAddress,
    email_verified: false,
  } : {}) };
}
