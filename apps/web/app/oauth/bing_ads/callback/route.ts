import { auth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { requireWorkspace } from "@/lib/workspace";
import { requireMicrosoftConnectionAccess } from "@/lib/microsoft/access";
import { credentials, encryptionKey, MICROSOFT_CALLBACK, saveMicrosoftConnection, verifyMicrosoftConnection } from "@/lib/microsoft/connection";
import { consumeMicrosoftSession, MICROSOFT_COOKIE, MICROSOFT_RETURN_COOKIE } from "@/lib/microsoft/session";
import { exchangeBingCode } from "../../../../../mcp/src/sources/bing_ads/oauth";
import { CLOSE_RETURN_VALUE, pluginReturnUrl } from "@/lib/chatgpt-plugin";
export async function GET(request: NextRequest) {
  await auth.protect();
  const workspace = await requireWorkspace();
  const jar = await cookies();
  const cookie = jar.get(MICROSOFT_COOKIE)?.value;
  jar.set(MICROSOFT_COOKIE, "", { path: "/oauth/bing_ads", maxAge: 0, httpOnly: true, secure: true, sameSite: "lax" });
  const closeTab = jar.get(MICROSOFT_RETURN_COOKIE)?.value === CLOSE_RETURN_VALUE;
  if (closeTab) jar.set(MICROSOFT_RETURN_COOKIE, "", { path: "/oauth/bing_ads", maxAge: 0, httpOnly: true, secure: true, sameSite: "lax" });
  let result = "failed";
  let environment = "sandbox";
  let accountCount = 0;
  try {
    const s = consumeMicrosoftSession(cookie ?? "", request.nextUrl.searchParams.get("state") ?? "", workspace.orgId, workspace.userId, encryptionKey());
    environment = s.environment;
    requireMicrosoftConnectionAccess(workspace, s.environment, s.identity);
    if (request.nextUrl.searchParams.has("error")) throw new Error("denied");
    const tokens = await exchangeBingCode(credentials(s.identity), request.nextUrl.searchParams.get("code") ?? "", MICROSOFT_CALLBACK, s.verifier);
    const id=await saveMicrosoftConnection(workspace, s.identity, tokens, s.environment,s.connectionId);
    result = "authorized";
    accountCount = (await verifyMicrosoftConnection(workspace, s.environment,id)).length;
    result = "verified";
  } catch {}
  const destination = closeTab && environment === "production"
    ? pluginReturnUrl(CLOSE_RETURN_VALUE, result === "verified" ? { connection: "ok", platform: "bing_ads", accounts: String(accountCount) } : { connection: "failed", platform: "bing_ads", reason: "microsoft_failed" })
    : environment === "production"
    ? `/dashboard/sources?source=bing_ads&connection=${result === "verified" ? "ok" : "microsoft_failed"}&accounts=${accountCount}`
    : `/dashboard/internal/microsoft-qa?connection=${result}&environment=${environment}`;
  return NextResponse.redirect(new URL(destination, MICROSOFT_CALLBACK));
}
