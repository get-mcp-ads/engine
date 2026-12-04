import { shopifyWebhookIsSigned } from "@get-mcp-ads/db/shopify";
import { shopifyApp } from "@/lib/shopify/connect";
import { handleShopifyWebhook } from "@/lib/shopify/webhooks";

export const runtime = "nodejs";
export const maxDuration = 30;

const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  const app = shopifyApp();
  if (!app) return reply(404);
  const body = await request.arrayBuffer();
  if (!(await shopifyWebhookIsSigned(body, request.headers.get("x-shopify-hmac-sha256"), app.clientSecret))) return reply(401);
  try {
    await handleShopifyWebhook(request.headers.get("x-shopify-topic") ?? "", request.headers.get("x-shopify-shop-domain"), request.headers.get("x-shopify-triggered-at"));
    return reply(200);
  } catch (error) {
    console.error("[webhooks:shopify]", error);
    return reply(500);
  }
}
