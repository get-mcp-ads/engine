import { NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url";
import { clearedShopifyCookie, SHOPIFY_GRANT_COOKIE, SHOPIFY_STATE_COOKIE, type ShopifyOutcome } from "@/lib/shopify/connect";

export function shopifyDashboard(params: Record<string, string> = {}): URL {
  const url = new URL("/dashboard/sources", appUrl());
  url.searchParams.set("source", "shopify");
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url;
}

export const shopifyFailure = (reason: string) => shopifyDashboard({ connection: "failed", platform: "shopify", reason: reason });

export function shopifyOutcomeUrl(outcome: ShopifyOutcome): URL {
  if (outcome.kind === "connected") return shopifyDashboard({ connection: "ok", platform: "shopify", accounts: "1", ...(outcome.ticked ? { ticked: "1" } : {}), ...(outcome.again ? { again: "1" } : {}) });
  return shopifyFailure(outcome.kind === "elsewhere" ? "shopify_store_elsewhere" : outcome.kind === "scopes_missing" ? "shopify_scopes_missing" : "forbidden");
}

export function endShopifyRoundTrip(url: URL | string, keepGrant = false): NextResponse {
  const response = NextResponse.redirect(url, { status: 303 });
  response.headers.set("Cache-Control", "no-store");
  for (const name of keepGrant ? [SHOPIFY_STATE_COOKIE] : [SHOPIFY_STATE_COOKIE, SHOPIFY_GRANT_COOKIE]) {
    const cleared = clearedShopifyCookie(name);
    response.cookies.set(cleared.name, cleared.value, cleared.options);
  }
  return response;
}
