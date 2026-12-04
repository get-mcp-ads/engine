import { DataError } from "./contracts";
export type SourceAvailability = { ADS_OPENAI_ENABLED?: string; ADS_SHOPIFY_CLIENT_ID?: string };
export const dataSourceEnabled = (source: string, env: SourceAvailability) =>
  source === "openai_ads" ? env.ADS_OPENAI_ENABLED === "true" : source === "shopify" ? Boolean(env.ADS_SHOPIFY_CLIENT_ID) : true;
export const SOURCE_DISABLED_LABEL = (source: string) => (source === "shopify" ? "Shopify" : "ChatGPT Ads");
export function requireDataSourceEnabled(source: string, env: SourceAvailability) {
  if (!dataSourceEnabled(source, env)) throw new DataError("SOURCE_DISABLED", `${SOURCE_DISABLED_LABEL(source)} is not enabled on this deployment.`, 503);
}
