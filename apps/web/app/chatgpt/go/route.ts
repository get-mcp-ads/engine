import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import { auth } from "@/lib/auth";
import { CHATGPT_RETURN_VALUE, CLOSE_RETURN_VALUE, pluginReturnUrl, readPluginToken } from "@/lib/chatgpt-plugin";
import { isPlatformId } from "@/lib/oauth/providers";
import { requireWorkspace, workspaceFor } from "@/lib/workspace";

export async function GET(request: NextRequest) {
  const claim = readPluginToken(request.nextUrl.searchParams.get("t"), "handoff");
  const done = (reason: string) => {
    if (claim ? claim.finish === "close" : request.nextUrl.searchParams.get("finish") === CLOSE_RETURN_VALUE) {
      const response = NextResponse.redirect(new URL(pluginReturnUrl(CLOSE_RETURN_VALUE, { connection: "failed", reason: reason }), appUrl()), 303);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const target = new URL("/chatgpt/connected", appUrl());
    target.searchParams.set("connection", "failed");
    target.searchParams.set("reason", reason);
    const response = NextResponse.redirect(target, 303);
    response.headers.set("Cache-Control", "no-store");
    return response;
  };

  await auth.protect();
  if (!claim) return done("link_expired");
  const actor = await requireWorkspace();
  if (actor.userId !== claim.userId) return done("other_account");
  const scope = await workspaceFor(actor.userId, null, claim.orgId, claim.workspaceId, "", true);
  if (!scope) return done("access_removed");

  let path: string;
  if (claim.to === "connect") {
    const back = claim.finish === "close" ? CLOSE_RETURN_VALUE : CHATGPT_RETURN_VALUE;
    const connection = claim.connectionId ? `&connection=${claim.connectionId}` : "";
    if (claim.platform === "openai_ads") path = `/dashboard/sources/chatgpt-ads?return=${back}${connection}`;
    else if (claim.platform === "adjust") path = `/dashboard/sources/adjust?return=${back}${connection}`;
    else if (claim.platform === "appsflyer") path = `/dashboard/sources/appsflyer?return=${back}${claim.connectionId ? `&connection=${claim.connectionId}` : ""}`;
    else if (claim.platform === "rtb_house") path = `/dashboard/sources/rtb-house?return=${back}`;
    else if (!claim.platform || !(isPlatformId(claim.platform) || claim.platform === "bing_ads")) return done("unknown_platform");
    else if (claim.platform === "apple_ads") path = `/dashboard/sources/apple-ads?return=${back}`;
    else path = `/oauth/${claim.platform}/start?return=${back}${connection}`;
  } else if (claim.to === "path" && claim.path) {
    path = claim.path;
  } else {
    path = "/dashboard/sources";
  }
  const target = new URL(path, appUrl());
  if (target.origin !== new URL(appUrl()).origin) return done("link_expired");
  const response = NextResponse.redirect(target, 303);
  response.headers.set("Cache-Control", "no-store");
  const options = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: 31536000 };
  response.cookies.set("gma_org", claim.orgId, options);
  if (claim.workspaceId) response.cookies.set("gma_workspace", claim.workspaceId, options);
  return response;
}
