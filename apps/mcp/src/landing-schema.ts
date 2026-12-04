import { z } from "zod";
import { calendarDate } from "./creative-workspace-schema";
import type { Metric, BusinessSource } from "./business-schema";

export const siteOrigin = z.string().max(500).url().refine(value => {
  try { const u = new URL(value); return ["https:", "http:"].includes(u.protocol) && !u.username && !u.password && !u.search && !u.hash && u.pathname === "/"; } catch { return false; }
}, "Choose one explicit site origin, e.g. https://www.example.com, without path, credentials or query.").transform(value => new URL(value).origin);
export const landingConfig = z.object({
  site_origin: siteOrigin,
  min_sessions: z.number().int().min(30).max(100000).default(100).describe("Minimum sessions in each compared GA4 segment before suggesting an investigation; not a significance threshold."),
  page_limit: z.number().int().min(1).max(24).default(12).describe("Maximum pages investigated per analytics source; selected Ads destinations are prioritized, then discovered pages. Totals are read directly for each chosen page."),
  key_event: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/).optional().describe("An explicitly chosen, registered GA4 key event, e.g. generate_lead or purchase. Otherwise uses the session rate for any configured key event."),
}).strict();
export const createLandingReview = landingConfig.extend({
  client_id: z.string().guid(), since: calendarDate, until: calendarDate,
  title: z.string().trim().min(1).max(120).optional(), request_id: z.string().guid(),
}).strict().superRefine((p,c) => { const days=(Date.parse(p.until)-Date.parse(p.since))/86400000+1; if(days<1 || days>90)c.addIssue({code:"custom",message:"Choose a period of 1–90 days."}); });
export const LANDING_SCHEMAS = {
  create_landing_page_review: createLandingReview,
  continue_landing_page_review: z.object({id:z.string().guid(),retry_source:z.string().max(350).optional()}).strict(),
  open_landing_page_review: z.object({id:z.string().guid()}).strict(),
  get_landing_page_evidence: z.object({id:z.string().guid(),page_id:z.string().min(1).max(2000).optional(),source_key:z.string().min(1).max(350).optional()}).strict().refine(p=>Boolean(p.page_id || p.source_key),"Choose an exact page_id or source_key from this review."),
};
export type LandingConfig = Omit<z.infer<typeof landingConfig>,"page_limit"> & {page_limit?:number};
export type Values = Record<string, number | null>;
export type LandingMapping = "reported_page" | "configured_destination" | "ambiguous" | "unavailable" | "outside_site";
export type LandingRecord = {
  id:string; name:string; matchExpression?:string; destinationReference?:{type:"tiktok_smart_plus";id:string}; url:string|null; originalUrls:string[]; mapping:LandingMapping;
  scope:"page"|"segment"|"ad"; entityType:"ad"|"landing_page"|"page"; adId:string|null; campaignId:string|null; campaignName:string|null;
  device:string|null; channel:string|null; current:Values; previous:Values;
};
export type LandingCoverage = {
  current:{loaded:boolean;returned:number;totalRows:number|null;partial:boolean};
  previous:{loaded:boolean;returned:number;totalRows:number|null;partial:boolean};
  matchedRecords:number; unassignedRecords:number; outsideSiteRecords:number; limit:number;
};
export type LandingSourceEvidence = { records:LandingRecord[]; coverage:LandingCoverage; metadataAsOf:string|null; warnings:string[] };
export type LandingSegment = {name:string;metrics:Metric[]};
export type LandingPageSource = {
  sourceKey:string; platform:BusinessSource["platform"]; label:string; currency:string|null; timezone:string|null;
  recordCount?:number; deviceCount?:number; channelCount?:number; partial:boolean; mappingMethods:LandingMapping[]; metrics:Metric[]; devices:LandingSegment[]; channels:LandingSegment[];
  records:LandingRecord[]; warnings:string[];
};
export type LandingFinding = {id:string;kind:"mobile_gap"|"rate_decline"|"coverage";title:string;detail:string;sourceKey:string;metricKey:string;device:string|null;evidence:string[];nextStep:string};
export type LandingPage = {detailsLoaded?:boolean;id:string;url:string;originalUrls:string[];sources:LandingPageSource[];findings:LandingFinding[]};
export type LandingPages = {siteOrigin:string;pages:LandingPage[];unassigned:{sourceKey:string;records:LandingRecord[]}[];coverage:{sourceKey:string;status:string;coverage:LandingCoverage|null}[];methodology:string[]};
