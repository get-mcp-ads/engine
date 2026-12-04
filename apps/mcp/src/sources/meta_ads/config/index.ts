import { serverConfigSchema } from "./schema.js";
import type { ServerConfig } from "./types.js";
import { logger } from "../core/logger.js";

export function loadConfig(): ServerConfig {
  const env = process.env;

  const raw: Record<string, unknown> = {
    port: env["PORT"] ? parseInt(env["PORT"], 10) : 3100,
    logLevel: env["LOG_LEVEL"] ?? "info",
  };

  if (env["META_ACCESS_TOKEN"]) {
    raw.meta = {
      accessToken: env["META_ACCESS_TOKEN"],
      ...(env["META_API_VERSION"] && { apiVersion: env["META_API_VERSION"] }),
    };
  }

  if (env["TIKTOK_ACCESS_TOKEN"]) {
    raw.tiktok = {
      accessToken: env["TIKTOK_ACCESS_TOKEN"],
      ...(env["TIKTOK_ADVERTISER_ID"] && { defaultAdvertiserId: env["TIKTOK_ADVERTISER_ID"] }),
    };
  }

  if (
    env["GOOGLE_ADS_DEVELOPER_TOKEN"] &&
    env["GOOGLE_ADS_CLIENT_ID"] &&
    env["GOOGLE_ADS_CLIENT_SECRET"] &&
    env["GOOGLE_ADS_REFRESH_TOKEN"]
  ) {
    raw.googleAds = {
      developerToken: env["GOOGLE_ADS_DEVELOPER_TOKEN"],
      clientId: env["GOOGLE_ADS_CLIENT_ID"],
      clientSecret: env["GOOGLE_ADS_CLIENT_SECRET"],
      refreshToken: env["GOOGLE_ADS_REFRESH_TOKEN"],
      ...(env["GOOGLE_ADS_LOGIN_CUSTOMER_ID"] && {
        loginCustomerId: env["GOOGLE_ADS_LOGIN_CUSTOMER_ID"],
      }),
    };
  }

  if (env["GA4_CLIENT_ID"] && env["GA4_CLIENT_SECRET"] && env["GA4_REFRESH_TOKEN"]) {
    raw.ga4 = {
      clientId: env["GA4_CLIENT_ID"],
      clientSecret: env["GA4_CLIENT_SECRET"],
      refreshToken: env["GA4_REFRESH_TOKEN"],
    };
  }

  const result = serverConfigSchema.safeParse(raw);
  if (!result.success) {
    logger.error("config", "Invalid configuration", result.error.flatten());
    throw new Error(`Invalid configuration: ${result.error.message}`);
  }

  const config = result.data as ServerConfig;

  const platforms = [
    config.meta && "Meta Ads",
    config.tiktok && "TikTok Ads",
    config.googleAds && "Google Ads",
    config.ga4 && "GA4",
  ].filter(Boolean);

  if (platforms.length === 0) {
    logger.warn("config", "No platforms configured. Set environment variables to enable platforms.");
  } else {
    logger.system(`Enabled platforms: ${platforms.join(", ")}`);
  }

  return config;
}

export type { ServerConfig } from "./types.js";
