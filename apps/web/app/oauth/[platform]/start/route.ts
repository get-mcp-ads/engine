import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { pluginReturn } from "@/lib/chatgpt-plugin";
import { connectionIntent, validateConnectionTarget } from "@/lib/oauth/connection-intent";
import { beginAuthorization, OAuthError } from "@/lib/oauth/flow";
import { googleDataManagerRequested } from "@/lib/oauth/google-data-manager";
import { metaPagePostsRequested } from "@/lib/oauth/meta-page-posts";
import { isPlatformId } from "@/lib/oauth/providers";
import { roundTripCookieName, workspaceCookieName } from "@/lib/oauth/round-trip-cookies";
import { requireRedditConnectionAccess } from "@/lib/reddit/access";
import { sourceScope } from "@/lib/source-owner";
import { requireWorkspace } from "@/lib/workspace";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ platform: string }> },
) {
  const { platform } = await context.params;
  const back = pluginReturn(request.nextUrl.searchParams.get("return"));
  await auth.protect();

  if (!isPlatformId(platform)) {
    return NextResponse.json({ error: "unknown_platform", platform }, { status: 404 });
  }

  try {
    const workspace = await requireWorkspace();
    const scope = sourceScope(workspace);
    if (!scope) throw new OAuthError("forbidden", "Your role cannot connect a source in this workspace.", 403);
    const connectionId = await validateConnectionTarget(workspace.orgId, platform, request.nextUrl.searchParams.get("connection"), scope.all ? undefined : scope.userId);
    if (platform === "reddit_ads") requireRedditConnectionAccess(workspace);
    const authorization = beginAuthorization(platform, {
      metaPagePosts: metaPagePostsRequested(platform, request.nextUrl.searchParams.get("pagePosts"), workspace.orgId),
      googleDataManager: googleDataManagerRequested(platform, request.nextUrl.searchParams.get("dataManager"), workspace.orgId),
    });
    const options = authorization.cookies[0].options;
    authorization.cookies.push({
      name: roundTripCookieName("intent", platform),
      value: connectionIntent(workspace.orgId, workspace.userId, platform, new URL(authorization.url).searchParams.get("state")!, connectionId),
      options,
    });
    const workspaceCookie = workspaceCookieName(platform);
    if (workspaceCookie) authorization.cookies.push({ name: workspaceCookie, value: workspace.orgId, options });
    if (back) authorization.cookies.push({ name: roundTripCookieName("return", platform), value: back, options });
    const response = NextResponse.redirect(authorization.url, { status: 302 });
    for (const cookie of authorization.cookies) response.cookies.set(cookie.name, cookie.value, cookie.options);
    return response;
  } catch (error) {
    if (error instanceof OAuthError) {
      return NextResponse.json({ error: error.code, message: error.message, platform }, { status: error.status });
    }
    throw error;
  }
}
