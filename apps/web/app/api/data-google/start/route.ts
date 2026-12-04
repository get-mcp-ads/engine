import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { randomSecret, sha256, base64url } from "@get-mcp-ads/data/crypto";
import { GOOGLE_SCOPES } from "@get-mcp-ads/data/google";
import { dataSql, sameOrigin } from "@/lib/data-api";
import { requireWorkspace } from "@/lib/workspace";

export async function POST(request: Request) {
  const session = await auth();
  if (!session.userId) return new Response(null, { status: 401 });
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const w = await requireWorkspace();
  if (w.permission !== "write")
    return new Response(null, { status: 403 });
  const client = process.env.DATA_GOOGLE_CLIENT_ID;
  if (
    !client ||
    !process.env.DATA_GOOGLE_CLIENT_SECRET ||
    !process.env.TOKEN_ENCRYPTION_KEY
  )
    return Response.json(
      { error: { message: "Google destinations are not configured yet." } },
      { status: 503 },
    );
  const form = await request.formData(),
    kind = form.get("kind");
  if (kind !== "sheets" && kind !== "cloud")
    return new Response(null, { status: 400 });
  const exportId=form.get('export_id'),revision=Number(form.get('revision'));
  if(exportId){
    if(typeof exportId!=='string'||!/^[0-9a-f-]{36}$/i.test(exportId)||!Number.isInteger(revision)||revision<1||kind!=='sheets')return new Response(null,{status:400});
    const [e]=await dataSql`SELECT id FROM data_sheet_exports WHERE org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND id=${exportId} AND revision=${revision} AND state<>'archived'`;
    if(!e)return new Response('This export changed. Reload it before connecting.',{status:409});
  }
  const state = randomSecret(""),
    verifier = randomSecret(""),
    scopes = [...GOOGLE_SCOPES[kind]];
  const challenge = base64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  await dataSql`INSERT INTO data_oauth_states(workspace_id,token_hash,org_id,user_id,verifier,scopes,expires_at,sheet_export_id,sheet_revision) VALUES(${w.workspaceId},${await sha256(state)},${w.orgId},${w.userId},${verifier},${JSON.stringify(scopes)}::jsonb,now()+interval '10 minutes',${exportId||null},${exportId?revision:null})`;
  (await cookies()).set("gma_data_oauth", state, {
    httpOnly: true,
    secure: new URL(request.url).protocol === "https:",
    sameSite: "lax",
    path: "/api/data-google",
    maxAge: 600,
  });
  const origin = new URL(process.env.APP_BASE_URL || request.url).origin;
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: client,
    redirect_uri: `${origin}/api/data-google/callback`,
    response_type: "code",
    scope: scopes.join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return Response.redirect(url, 303);
}
