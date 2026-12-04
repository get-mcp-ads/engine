import { z } from "zod";
import { logger } from "./core/logger.js";

const configSchema = z.object({
  allowedAccountIds: z.array(z.string()).optional(),
  loginCustomers: z.record(z.string(), z.string()).optional(),
  developerToken: z.string().min(1, "GOOGLE_ADS_DEVELOPER_TOKEN is required"),
  clientId: z.string().min(1, "GOOGLE_ADS_CLIENT_ID is required"),
  clientSecret: z.string().min(1, "GOOGLE_ADS_CLIENT_SECRET is required"),
  refreshToken: z.string().min(1, "GOOGLE_ADS_REFRESH_TOKEN is required"),
  loginCustomerId: z.string().optional(),
  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type GoogleAdsConfig = z.infer<typeof configSchema>;

export function loadConfig(): GoogleAdsConfig {
  const raw = {
    developerToken: process.env["GOOGLE_ADS_DEVELOPER_TOKEN"] ?? "",
    clientId: process.env["GOOGLE_ADS_CLIENT_ID"] ?? "",
    clientSecret: process.env["GOOGLE_ADS_CLIENT_SECRET"] ?? "",
    refreshToken: process.env["GOOGLE_ADS_REFRESH_TOKEN"] ?? "",
    loginCustomerId: process.env["GOOGLE_ADS_LOGIN_CUSTOMER_ID"] || undefined,
    logLevel: process.env["LOG_LEVEL"] ?? "info",
  };

  const result = configSchema.safeParse(raw);
  if (!result.success) {
    const missing = result.error.issues.map(i => i.message).join(", ");
    logger.error("config", `Missing credentials: ${missing}`);
    throw new Error(`Missing Google Ads credentials: ${missing}`);
  }

  logger.system("Google Ads MCP Server configured");
  return result.data;
}
