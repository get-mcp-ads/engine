import { z } from "zod";
import { logger } from "./core/logger.js";

export const LINKEDIN_DEFAULT_VERSION = "202608";

const configSchema = z
  .object({
    accessToken: z.string().optional(),
    refreshToken: z.string().optional(),
    clientId: z.string().optional(),
    clientSecret: z.string().optional(),
    apiVersion: z.string().regex(/^\d{6}$/).default(LINKEDIN_DEFAULT_VERSION),
    defaultAdAccountId: z.string().optional(),
    logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
  })
  .refine((config) => {
    if (config.accessToken) return true;
    return Boolean(config.refreshToken && config.clientId && config.clientSecret);
  }, {
    message:
      "Set LINKEDIN_ACCESS_TOKEN, or LINKEDIN_REFRESH_TOKEN with LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET",
  });

export type LinkedInConfig = z.infer<typeof configSchema>;

export function loadConfig(): LinkedInConfig {
  const raw = {
    accessToken: process.env["LINKEDIN_ACCESS_TOKEN"] || undefined,
    refreshToken: process.env["LINKEDIN_REFRESH_TOKEN"] || undefined,
    clientId: process.env["LINKEDIN_CLIENT_ID"] || undefined,
    clientSecret: process.env["LINKEDIN_CLIENT_SECRET"] || undefined,
    apiVersion: process.env["LINKEDIN_API_VERSION"] || LINKEDIN_DEFAULT_VERSION,
    defaultAdAccountId: process.env["LINKEDIN_AD_ACCOUNT_ID"] || undefined,
    logLevel: process.env["LOG_LEVEL"] ?? "info",
  };

  const result = configSchema.safeParse(raw);
  if (!result.success) {
    const message = result.error.issues.map((issue) => issue.message).join(", ");
    logger.error("config", `Missing credentials: ${message}`);
    throw new Error(`Missing LinkedIn credentials: ${message}`);
  }

  logger.system("LinkedIn Ads MCP Server configured");
  return result.data;
}
