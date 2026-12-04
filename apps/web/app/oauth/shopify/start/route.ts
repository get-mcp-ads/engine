import { auth } from "@/lib/auth";
import { NextResponse, type NextRequest } from "next/server";
import { shopifyAuthorizeUrl, shopifyMissingScopes, shopifyQueryIsSigned, shopifyShopDomain } from "@get-mcp-ads/db/shopify";
import { SHOPIFY_LINK_MAX_AGE_SECONDS, shopifyApp, shopifyRedirectUri, shopifyRows, shopifyStateCookie, shopifyStoreToReconnect } from "@/lib/shopify/connect";
import { shopifyDashboard, shopifyFailure } from "@/lib/shopify/routes";
import { sourceScope } from "@/lib/source-owner";
import { requireWorkspace } from "@/lib/workspace";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const app = shopifyApp();
  if (!app) return NextResponse.json({ error: "unknown_platform", platform: "shopify" }, { status: 404 });
  const params = request.nextUrl.searchParams;

  if (params.has("hmac") || params.has("shop")) {
    const shop = shopifyShopDomain(params.get("shop"));
    if (!shop || !(await shopifyQueryIsSigned(params, app.clientSecret, { maxAgeSeconds: SHOPIFY_LINK_MAX_AGE_SECONDS })))
      return NextResponse.json({ error: "invalid_request", message: "Open Get MCP Ads from the Apps page of your Shopify admin." }, { status: 400 });
    const [active] = (await shopifyRows(shop)).filter((row) => row.status === "active");
    if (active && shopifyMissingScopes(active.scope ?? "").length === 0) return NextResponse.redirect(shopifyDashboard(), { status: 303 });
    return authorize(shop, app.clientId);
  }

  await auth.protect();
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return NextResponse.redirect(shopifyFailure("forbidden"), { status: 303 });
  const shop = await shopifyStoreToReconnect(workspace.orgId, params.get("connection"), scope.all ? undefined : scope.userId);
  if (!shop) return NextResponse.redirect(shopifyFailure("shopify_install_from_admin"), { status: 303 });
  return authorize(shop, app.clientId, workspace.orgId);
}

async function authorize(shop: string, clientId: string, orgId?: string): Promise<NextResponse> {
  const state = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  const response = NextResponse.redirect(shopifyAuthorizeUrl(shop, clientId, shopifyRedirectUri(), state), { status: 303 });
  response.headers.set("Cache-Control", "no-store");
  const cookie = shopifyStateCookie({ shop, state, ...(orgId ? { orgId } : {}) });
  response.cookies.set(cookie.name, cookie.value, cookie.options);
  return response;
}
