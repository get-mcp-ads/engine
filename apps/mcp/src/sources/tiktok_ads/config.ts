import { z } from "zod";
import { logger } from "./core/logger.js";

const configSchema = z.object({
  allowedAccountIds: z.array(z.string()).optional(),
  accessToken: z.string().min(1, "TIKTOK_ACCESS_TOKEN is required"),
  appId: z.string().min(1, "TIKTOK_APP_ID is required"),
  appSecret: z.string().optional(),
  defaultAdvertiserId: z.string().optional(),
  tiktokEnvironment: z.enum(["production", "sandbox"]).optional(),
  sandboxAdvertiserId: z.string().regex(/^\d+$/).optional(),
  defaultBusinessCenterId: z.string().optional(),
  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type TikTokConfig = z.infer<typeof configSchema>;

export function loadConfig(): TikTokConfig {
  const raw = {
    accessToken: process.env["TIKTOK_ACCESS_TOKEN"] ?? "",
    appId: process.env["TIKTOK_APP_ID"] ?? "",
    appSecret: process.env["TIKTOK_APP_SECRET"] || undefined,
    defaultAdvertiserId: process.env["TIKTOK_ADVERTISER_ID"] || undefined,
    tiktokEnvironment: process.env["TIKTOK_ENVIRONMENT"],
    sandboxAdvertiserId: process.env["TIKTOK_SANDBOX_ADVERTISER_ID"],
    defaultBusinessCenterId: process.env["TIKTOK_BC_ID"] || process.env["TIKTOK_BUSINESS_CENTER_ID"] || undefined,
    logLevel: process.env["LOG_LEVEL"] ?? "info",
  };

  const result = configSchema.safeParse(raw);
  if (!result.success) {
    const missing = result.error.issues.map((issue) => issue.message).join(", ");
    logger.error("config", `Missing TikTok credentials: ${missing}`);
    throw new Error(`Missing TikTok credentials: ${missing}`);
  }

  logger.system("TikTok Ads MCP Server configured");
  return result.data;
}
