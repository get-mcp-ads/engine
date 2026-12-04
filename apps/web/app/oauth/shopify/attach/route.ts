import { auth } from "@/lib/auth";
import { type NextRequest, type NextResponse } from "next/server";
import { attachShopifyStore, keepShopifyStoreConnected, readShopifyGrant, SHOPIFY_GRANT_COOKIE } from "@/lib/shopify/connect";
import { endShopifyRoundTrip, shopifyFailure, shopifyOutcomeUrl } from "@/lib/shopify/routes";
import { requireWorkspace } from "@/lib/workspace";

export async function GET(request: NextRequest): Promise<NextResponse> {
  await auth.protect();
  const workspace = await requireWorkspace();
  const grant = readShopifyGrant(request.cookies.get(SHOPIFY_GRANT_COOKIE)?.value);
  if (!grant) return endShopifyRoundTrip(shopifyFailure("shopify_grant_expired"));
  try {
    const keptIn = await keepShopifyStoreConnected(grant);
    if (keptIn) return endShopifyRoundTrip(shopifyOutcomeUrl(keptIn === workspace.orgId ? { kind: "connected", ticked: false, again: true } : { kind: "elsewhere" }));
    return endShopifyRoundTrip(shopifyOutcomeUrl(await attachShopifyStore(workspace, grant)));
  } catch (error) {
    console.error("[oauth:shopify] the waiting store could not be saved", error);
    return endShopifyRoundTrip(shopifyFailure("erreur_interne"));
  }
}
