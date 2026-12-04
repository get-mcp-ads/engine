import { z } from "zod";

const metaSchema = z.object({
  accessToken: z.string().min(1),
  apiVersion: z.string().optional(),
});

const tiktokSchema = z.object({
  accessToken: z.string().min(1),
  defaultAdvertiserId: z.string().optional(),
});

const googleAdsSchema = z.object({
  developerToken: z.string().min(1),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
  loginCustomerId: z.string().optional(),
});

const ga4Schema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
});

export const serverConfigSchema = z.object({
  meta: metaSchema.optional(),
  tiktok: tiktokSchema.optional(),
  googleAds: googleAdsSchema.optional(),
  ga4: ga4Schema.optional(),
  port: z.number().int().min(1).max(65535).default(3100),
  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type ValidatedConfig = z.infer<typeof serverConfigSchema>;
