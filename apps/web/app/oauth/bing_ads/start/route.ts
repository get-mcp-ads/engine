import { validateConnectionTarget } from "@/lib/oauth/connection-intent";
import { auth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { requireWorkspace } from "@/lib/workspace";
import { requireMicrosoftConnectionAccess } from "@/lib/microsoft/access";
import { sourceScope } from "@/lib/source-owner";
import { credentials, encryptionKey, MICROSOFT_CALLBACK } from "@/lib/microsoft/connection";
import { createMicrosoftSession, MICROSOFT_COOKIE, MICROSOFT_RETURN_COOKIE } from "@/lib/microsoft/session";
import { bingAuthorizationUrl } from "../../../../../mcp/src/sources/bing_ads/oauth";
import { CLOSE_RETURN_VALUE } from "@/lib/chatgpt-plugin";
export async function GET(request: NextRequest) {
  await auth.protect();
  const workspace = await requireWorkspace();
  try {
    const environment = request.nextUrl.searchParams.get("environment") ?? "production";
    if (environment !== "sandbox" && environment !== "production") throw new Error("microsoft_invalid_environment");
    const identity = request.nextUrl.searchParams.get("identity") ?? "Microsoft";
    if (identity !== "Microsoft" && identity !== "Google") throw new Error("microsoft_invalid_identity");
    requireMicrosoftConnectionAccess(workspace, environment, identity);
    const scope = sourceScope(workspace);
    if (!scope) throw new Error("microsoft_connection_unavailable");
    const connectionId=await validateConnectionTarget(workspace.orgId,"bing_ads",request.nextUrl.searchParams.get("connection"),scope.all ? undefined : scope.userId);
    const s = createMicrosoftSession(workspace.orgId, workspace.userId, identity, encryptionKey(), environment, connectionId);
    const response = NextResponse.redirect(await bingAuthorizationUrl(credentials(identity), MICROSOFT_CALLBACK, s.state, s.verifier));
    response.cookies.set(MICROSOFT_COOKIE, s.cookie, { httpOnly: true, secure: true, sameSite: "lax", path: "/oauth/bing_ads", maxAge: 600 });
    if (request.nextUrl.searchParams.get("return") === CLOSE_RETURN_VALUE) response.cookies.set(MICROSOFT_RETURN_COOKIE, CLOSE_RETURN_VALUE, { httpOnly: true, secure: true, sameSite: "lax", path: "/oauth/bing_ads", maxAge: 600 });
    return response;
  } catch { return NextResponse.json({ error: "microsoft_connection_unavailable" }, { status: 403 }); }
}
