import { recordAudit } from "@get-mcp-ads/db/audit";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import { auth } from "@/lib/auth";
import { CLOSE_RETURN_VALUE, pluginReturn, type PluginReturn } from "@/lib/chatgpt-plugin";
import { autoSelectSingleAccount, saveConnection } from "@/lib/connections";
import { readConnectionIntent, validateConnectionTarget } from "@/lib/oauth/connection-intent";
import { consumeState, exchangeCode, OAuthError } from "@/lib/oauth/flow";
import { isPlatformId, PROVIDERS } from "@/lib/oauth/providers";
import { roundTripCookies, workspaceCookieName } from "@/lib/oauth/round-trip-cookies";
import { listAvailableAccounts } from "@/lib/platform-accounts";
import { requireRedditConnectionAccess } from "@/lib/reddit/access";
import { sourceScope } from "@/lib/source-owner";
import { requireWorkspace } from "@/lib/workspace";
import { workspaceSql } from "@/lib/workspace-db";

type Clear = (response: NextResponse) => NextResponse;

function backToDashboard(clear: Clear, params: Record<string, string>, back: PluginReturn | null): NextResponse {
  const target = new URL(
    back === CLOSE_RETURN_VALUE
      ? "/oauth/done"
      : back === "chatgpt"
        ? "/chatgpt/connected"
        : params.platform === "reddit_ads" && process.env.ADS_REDDIT_MCP_ENABLED !== "true"
          ? "/dashboard/reddit-preview"
          : `/dashboard/sources?source=${params.platform}`,
    appUrl(),
  );
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  return clear(NextResponse.redirect(target, { status: 302 }));
}

const WORKSPACE_BOUND: Record<string, string> = {
  reddit_ads: "Reddit",
  linkedin_ads: "LinkedIn",
  amazon_ads: "Amazon",
  apple_ads: "Apple",
};

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ platform: string }> },
): Promise<NextResponse> {
  const { platform } = await context.params;
  const cookies = roundTripCookies(request.cookies, platform);
  const clear: Clear = (response) => {
    cookies.clear(response.cookies);
    return response;
  };
  const back = pluginReturn(cookies.get("return"));
  await auth.protect();

  if (!isPlatformId(platform)) {
    return NextResponse.json({ error: "unknown_platform", platform }, { status: 404 });
  }

  const url = new URL(request.url);
  if (url.searchParams.get("error")) {
    return backToDashboard(clear, { connection: "declined", platform: platform }, back);
  }

  const codeParam = PROVIDERS[platform].dialect?.codeParam ?? "code";
  const code = url.searchParams.get(codeParam) ?? url.searchParams.get("code");
  if (!code) {
    return backToDashboard(clear, { connection: "failed", platform: platform, reason: "missing_code" }, back);
  }

  try {
    const verifier = consumeState(platform, url.searchParams.get("state"), cookies.get("state"), cookies.get("verifier"));
    const workspace = await requireWorkspace();
    const scope = sourceScope(workspace);
    if (!scope) throw new OAuthError("forbidden", "Your role cannot connect a source in this workspace.", 403);
    const owner = scope.all ? undefined : scope.userId;
    const connectionId = readConnectionIntent(cookies.get("intent"), workspace.orgId, workspace.userId, platform, url.searchParams.get("state"));
    if (connectionId && (platform === "tiktok_ads" || owner)) await validateConnectionTarget(workspace.orgId, platform, connectionId, owner);
    if (platform === "reddit_ads") requireRedditConnectionAccess(workspace);
    const bound = WORKSPACE_BOUND[platform];
    if (bound && request.cookies.get(workspaceCookieName(platform)!)?.value !== workspace.orgId) {
      throw new OAuthError("workspace_changed", `Restart ${bound} authorization in this workspace.`);
    }
    const tokens = await exchangeCode(platform, code, verifier, cookies.get("googleClient"));

    let available: Awaited<ReturnType<typeof listAvailableAccounts>> = [];
    try {
      available = await listAvailableAccounts(platform, tokens.accessToken, process.env.ADS_GOOGLE_DEVELOPER_TOKEN);
    } catch (error) {
      console.warn(`[oauth:${platform}] account discovery failed`, error);
    }

    const savedId = await saveConnection(workspace.orgId, platform, tokens, available, connectionId, undefined, { userId: workspace.userId, scoped: Boolean(owner) });
    await recordAudit(workspaceSql, { orgId: workspace.orgId, userId: workspace.userId, action: "platform.connected", platform });

    let ticked: string | null = null;
    try {
      ticked = owner ? null : await autoSelectSingleAccount(workspace.orgId, platform, available, savedId);
    } catch (error) {
      console.warn(`[oauth:${platform}] automatic selection failed`, error);
    }

    return backToDashboard(clear, {
      connection: "ok",
      platform: platform,
      accounts: String(available.length),
      ...(ticked ? { ticked: "1" } : {}),
    }, back);
  } catch (error) {
    const reason = error instanceof OAuthError ? error.code : "erreur_interne";
    if (!(error instanceof OAuthError)) console.error(`[oauth:${platform}] callback failed`, error);
    return backToDashboard(clear, { connection: "failed", platform: platform, reason: reason }, back);
  }
}
