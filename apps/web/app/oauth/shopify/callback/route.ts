import { auth } from "@/lib/auth";
import { NextResponse, type NextRequest } from "next/server";
import { exchangeShopifyCode, shopifyQueryIsSigned, shopifyShopDomain } from "@get-mcp-ads/db/shopify";
import { appUrl } from "@/lib/app-url";
import { attachShopifyStore, keepShopifyStoreConnected, readShopifyState, SHOPIFY_STATE_COOKIE, shopifyApp, shopifyGrantCookie, shopifyStoreName, type ShopifyGrant } from "@/lib/shopify/connect";
import { endShopifyRoundTrip, shopifyDashboard, shopifyFailure, shopifyOutcomeUrl } from "@/lib/shopify/routes";
import { requireWorkspace } from "@/lib/workspace";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const app = shopifyApp();
  if (!app) return NextResponse.json({ error: "unknown_platform", platform: "shopify" }, { status: 404 });
  const params = request.nextUrl.searchParams;
  const trip = readShopifyState(request.cookies.get(SHOPIFY_STATE_COOKIE)?.value);
  const shop = shopifyShopDomain(params.get("shop"));
  const code = params.get("code");
  if (!trip || !shop || shop !== trip.shop || params.get("state") !== trip.state) return endShopifyRoundTrip(shopifyFailure("etat_invalide"));
  if (!code || !(await shopifyQueryIsSigned(params, app.clientSecret))) return endShopifyRoundTrip(shopifyFailure("missing_code"));

  let grant: ShopifyGrant;
  try {
    const tokens = await exchangeShopifyCode(shop, app.clientId, app.clientSecret, code);
    grant = { shop, tokens, name: await shopifyStoreName(shop, tokens.accessToken) };
  } catch (error) {
    console.error("[oauth:shopify] the code could not be exchanged", error);
    return endShopifyRoundTrip(shopifyFailure("echange_refuse"));
  }

  let keptIn: string | null;
  try {
    keptIn = await keepShopifyStoreConnected(grant);
  } catch (error) {
    console.error("[oauth:shopify] the store's connection could not be refreshed", error);
    return endShopifyRoundTrip(shopifyFailure("erreur_interne"));
  }

  const { userId } = await auth();
  if (!userId) {
    if (keptIn) return endShopifyRoundTrip(shopifyDashboard());
    const response = endShopifyRoundTrip(new URL("/oauth/shopify/attach", appUrl()), true);
    const cookie = shopifyGrantCookie(grant);
    response.cookies.set(cookie.name, cookie.value, cookie.options);
    return response;
  }

  const workspace = await requireWorkspace();
  if (keptIn) return endShopifyRoundTrip(shopifyOutcomeUrl(keptIn === workspace.orgId ? { kind: "connected", ticked: false, again: true } : { kind: "elsewhere" }));
  if (trip.orgId && trip.orgId !== workspace.orgId) return endShopifyRoundTrip(shopifyFailure("workspace_changed"));
  try {
    return endShopifyRoundTrip(shopifyOutcomeUrl(await attachShopifyStore(workspace, grant)));
  } catch (error) {
    console.error("[oauth:shopify] the store could not be saved", error);
    return endShopifyRoundTrip(shopifyFailure("erreur_interne"));
  }
}
