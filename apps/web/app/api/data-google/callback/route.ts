import { recordAudit } from "@get-mcp-ads/db/audit";
import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { sha256, equalSecret } from "@get-mcp-ads/data/crypto";
import { encryptToken } from "@get-mcp-ads/db/crypto";
import { googleAccountLabel, GOOGLE_SCOPES } from "@get-mcp-ads/data/google";
import { dataSql,dataAuthorization,dataOrigin } from "@/lib/data-api";
import { requireWorkspace } from "@/lib/workspace";

export async function GET(request: Request) {
  const origin = new URL(process.env.APP_BASE_URL || request.url).origin;
  let returnPath="/dashboard/exports";
  const finish = async (status: string) => {
    return Response.redirect(
      `${origin}${returnPath}?google=${status}`,
      303,
    );
  };
  const session = await auth();
  if (!session.userId) return finish("sign-in-required");
  const w = await requireWorkspace();
  if (w.permission !== "write") return finish("admin-required");
  const url = new URL(request.url),
    state = url.searchParams.get("state"),
    code = url.searchParams.get("code");
  const jar = await cookies(),
    expected = jar.get("gma_data_oauth")?.value;
  jar.set("gma_data_oauth", "", {
    httpOnly: true,
    secure: new URL(request.url).protocol === "https:",
    sameSite: "lax",
    path: "/api/data-google",
    maxAge: 0,
  });
  if (!state || !expected || !equalSecret(state, expected))
    return finish("invalid-state");
  const [pending] = await dataSql<{
    sheet_export_id?:string;sheet_revision?:number;
    verifier: string;
    scopes: string[];
  }>`DELETE FROM data_oauth_states WHERE token_hash=${await sha256(state)} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND user_id=${w.userId} AND expires_at>now() RETURNING verifier,scopes,sheet_export_id,sheet_revision`;
  if(pending?.sheet_export_id)returnPath=`/exports/${pending.sheet_export_id}/google`;
  if (!pending || !code || url.searchParams.has("error"))
    return finish("cancelled");
  if (
    !process.env.DATA_GOOGLE_CLIENT_ID ||
    !process.env.DATA_GOOGLE_CLIENT_SECRET ||
    !process.env.TOKEN_ENCRYPTION_KEY
  )
    return finish("not-configured");
  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: process.env.DATA_GOOGLE_CLIENT_ID,
        client_secret: process.env.DATA_GOOGLE_CLIENT_SECRET,
        redirect_uri: `${origin}/api/data-google/callback`,
        code_verifier: pending.verifier,
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) return finish("exchange-failed");
    const token = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!token.access_token || !token.refresh_token)
      return finish("offline-access-required");
    const granted = (token.scope || "").split(" ");
    if (pending.scopes.some((s) => !granted.includes(s)))
      return finish("permissions-required");
    const credentials = encryptToken(
      JSON.stringify({
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        expires_at: Date.now() + (token.expires_in || 3600) * 1000,
      }),
      process.env.TOKEN_ENCRYPTION_KEY,
    );
    const label = granted.includes(GOOGLE_SCOPES.sheets[0])
      ? (await googleAccountLabel(token.access_token).catch(() => null))
        ?? "Google account (identity unavailable)"
      : "Google Cloud";
    const [connection] = await dataSql<{
      id: string;
    }>`INSERT INTO data_google_connections(workspace_id,org_id,label,scopes,encrypted_credentials,connected_by) VALUES(${w.workspaceId},${w.orgId},${label},${JSON.stringify(granted)}::jsonb,${credentials},${w.userId}) RETURNING id`;
    await recordAudit(dataSql,{orgId:w.orgId,workspaceId:w.workspaceId,userId:w.userId,action:"google.connected",resourceId:connection.id});
    await dataSql`INSERT INTO data_audit(org_id,actor,action,resource_id) VALUES(${w.orgId},${"user:" + w.userId},'google.connected',${connection.id})`;
    if(pending.sheet_export_id){
      const authorization=await dataAuthorization();
      const current=await fetch(`${dataOrigin()}/v1/sheet-exports/${pending.sheet_export_id}`,{headers:{Authorization:authorization},cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(!current.ok)return finish('export-changed');
      const value=await current.json();
      const updated=await fetch(`${dataOrigin()}/v1/sheet-exports/${pending.sheet_export_id}/update`,{method:'POST',headers:{Authorization:authorization,'Content-Type':'application/json'},body:JSON.stringify({revision:pending.sheet_revision,config:{...value.export.config,google_connection_id:connection.id}}),signal:AbortSignal.timeout(10000)});
      if(!updated.ok)return finish('export-changed');
    }
    return finish("connected");
  } catch {
    return finish("connection-failed");
  }
}
