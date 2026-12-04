import { z } from "zod";
import { AmazonAdsClient, AmazonAdsError, amazonAccount } from "@get-mcp-ads/db/amazon-ads";
import type { ToolShape } from "../../registry";

export type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void };
export type AmazonConfig = { accessToken: string; clientId: string; allowedAccountIds: string[]; jobSigningKey: string; orgId: string; profiles?: Record<string, { currency: string | null; timezone: string | null }> };
export const account = { accountId: z.string().regex(/^(NA|EU|FE):[1-9]\d{0,19}$/).describe("Exact selected account ID from list_accounts, including region, for example EU:123456. Regions cannot be interchanged.") };
export const id = z.string().regex(/^[1-9]\d{0,19}$/);
export const states = z.enum(["ENABLED", "PAUSED", "ARCHIVED"]);
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s, "Use a real calendar date.");
export const ok = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
export function register(c: Collector, name: string, description: string, shape: ToolShape, handler: (args: Record<string, any>) => Promise<unknown>) {
  const schema = z.object(shape).strict();
  c.tool(name, description, shape, async args => {
    try { return await handler(schema.parse(args)); }
    catch (error) {
      if (!(error instanceof AmazonAdsError) || args.confirm !== true) throw error;
      if (error.status === 429) {
        const wait = Number(error.retryAfter), retryAt = new Date(Date.now() + Math.min(600, Math.max(10, Number.isFinite(wait) ? wait : 60)) * 1000).toISOString();
        return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: `${error.message} Nothing was created or changed.`, applied: false, outcome: "rate_limited", retryAt, retrySafe: true }) }], _meta: { providerNotApplied: "rate_limited", providerRetryAt: retryAt } };
      }
      if (error.status >= 400 && error.status < 500) return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: error.message, httpStatus: error.status, applied: false, outcome: "rejected", retrySafe: false }) }] };
      throw error;
    }
  });
}
export function scoped(config: AmazonConfig, accountId: string) {
  if (!config.allowedAccountIds.includes(accountId)) throw new Error("This Amazon profile is not selected for this workspace.");
  return { ...amazonAccount(accountId), api: new AmazonAdsClient(config.accessToken, config.clientId) };
}
