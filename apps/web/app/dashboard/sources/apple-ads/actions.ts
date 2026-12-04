"use server";
import { auth } from "@/lib/auth";
import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { appleConnection, type AppleSql } from "@get-mcp-ads/db/apple-connection";
import { encryptToken, decryptToken } from "@get-mcp-ads/db/crypto";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { sourceScope } from "@/lib/source-owner";
import { listAvailableAccounts } from "@/lib/platform-accounts";

export async function refreshAppleAccounts(form: FormData) {
  await auth.protect();
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) throw new Error("Your role cannot refresh connections in this workspace.");
  const owner = scope.all ? null : scope.userId;
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!key) throw new Error("Token encryption is not configured.");
  const query: AppleSql = async (strings, ...values) => {
    const statement = sql.empty();
    strings.forEach((part, index) => { statement.append(sql.raw(part)); if (index < values.length) statement.append(sql`${values[index]}`); });
    return (await db().execute(statement)).rows;
  };
  let failed = false;
  try {
    const requestedId=String(form.get("connectionId")??"")||null;
    const targets=await query`SELECT id FROM ad_connections WHERE org_id=${workspace.orgId} AND platform='apple_ads' AND status='active' AND (${requestedId}::uuid IS NULL OR id=${requestedId}::uuid) AND (${owner}::uuid IS NULL OR created_by=${owner}::uuid)`;
    if(!targets.length) throw new Error("No connection found.");
    for(const target of targets) {
    const config = await appleConnection(query, process.env, { encrypt: async v => encryptToken(v, key), decrypt: async v => decryptToken(v, key) }, workspace.orgId,undefined,target.id);
    const [connection] = await query`SELECT id, encrypted_access_token FROM ad_connections WHERE org_id = ${workspace.orgId} AND platform = 'apple_ads' AND status = 'active' AND id=${target.id}::uuid`;
    if (!connection || decryptToken(connection.encrypted_access_token, key) !== config.accessToken) throw new Error("Connection changed.");
    const available = await listAvailableAccounts("apple_ads", config.accessToken);
    await db().execute(sql`UPDATE ad_connections SET metadata = metadata || jsonb_build_object('available', ${JSON.stringify(available)}::jsonb),
      account_ids = (SELECT COALESCE(jsonb_agg(a.value), '[]'::jsonb) FROM jsonb_array_elements_text(account_ids) a
        WHERE a.value IN (SELECT jsonb_array_elements_text(${JSON.stringify(available.map(a => a.id))}::jsonb))), updated_at = now()
      WHERE id = ${connection.id} AND encrypted_access_token = ${connection.encrypted_access_token} AND status = 'active'`);
    }
  } catch { failed = true; }
  redirect(failed ? "/dashboard?connection=failed&platform=apple_ads&reason=rediscovery_failed" : "/dashboard/sources?source=apple_ads");
}
