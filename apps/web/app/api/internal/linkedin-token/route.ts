import { createHmac, timingSafeEqual } from "node:crypto";
import { linkedinConnection } from "@get-mcp-ads/db/linkedin-tokens";
import type { XTokenSql } from "@get-mcp-ads/db/x-ads-tokens";
import { decryptToken, encryptToken } from "@get-mcp-ads/db/crypto";
import { workspaceSql } from "@/lib/workspace-db";

export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!key || !/^[0-9a-f]{64}$/i.test(key.trim())) return Response.json({ error: "Renewal unavailable." }, { status: 503, headers });
  const timestamp = request.headers.get("x-gma-timestamp") ?? "";
  const signature = request.headers.get("x-gma-signature") ?? "";
  if (!/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > 60_000 || !/^[0-9a-f]{64}$/.test(signature))
    return Response.json({ error: "Unauthorized." }, { status: 401, headers });
  const body = await request.text();
  if (body.length > 1024) return Response.json({ error: "Invalid request." }, { status: 400, headers });
  const expected = createHmac("sha256", Buffer.from(key.trim(), "hex")).update(`linkedin-token-refresh:v1:${timestamp}:${body}`).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex")))
    return Response.json({ error: "Unauthorized." }, { status: 401, headers });
  let input: { orgId: string; connectionId: string };
  try {
    input = JSON.parse(body);
    if (!input || Object.keys(input).sort().join() !== "connectionId,orgId" || !uuid.test(input.orgId) || !uuid.test(input.connectionId)) throw new Error();
  } catch { return Response.json({ error: "Invalid request." }, { status: 400, headers }); }
  try {
    const grant = await linkedinConnection(workspaceSql as unknown as XTokenSql, input.orgId, {
      connectionId: input.connectionId, clientId: process.env.ADS_LINKEDIN_CLIENT_ID, clientSecret: process.env.ADS_LINKEDIN_CLIENT_SECRET,
      encrypt: async value => encryptToken(value, key), decrypt: async value => decryptToken(value, key),
    });
    return Response.json({ encryptedAccessToken: encryptToken(grant.accessToken, key), allowedAccountIds: grant.allowedAccountIds, scope: grant.scope }, { headers });
  } catch (error) {
    const busy = error instanceof Error && /being renewed/.test(error.message);
    return Response.json({ error: busy ? "Renewal in progress." : "Reconnect LinkedIn Ads in Sources." }, { status: busy ? 409 : 403, headers });
  }
}
