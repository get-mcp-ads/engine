export interface MetaConfig {
  allowedAccountIds?: string[];
  accessToken: string;
  apiVersion?: string;
  appId?: string;
  appSecret?: string;
}

export interface TikTokConfig {
  accessToken: string;
  defaultAdvertiserId?: string;
}

export interface GoogleAdsConfig {
  developerToken: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  loginCustomerId?: string;
}

export interface GA4Config {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface ServerConfig {
  meta?: MetaConfig;
  tiktok?: TikTokConfig;
  googleAds?: GoogleAdsConfig;
  ga4?: GA4Config;
  port: number;
  logLevel: "debug" | "info" | "warn" | "error";
}
