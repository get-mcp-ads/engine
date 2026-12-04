import { z } from "zod";
import {
  DataError,
  isoDate,
  reportObjectSchema,
  reportSchema,
  sourceSchema,
  type ReportQuery,
} from "./contracts";

export const timezoneSchema = z
  .string()
  .max(100)
  .refine((v) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: v });
      return true;
    } catch {
      return false;
    }
  }, "Choose a valid timezone.");
export const sheetPeriodSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("today") }).strict(),
  z.object({ type: z.literal("fixed"), start: isoDate, end: isoDate }).strict(),
  z
    .object({
      type: z.literal("rolling"),
      days: z.number().int().min(1).max(3653),
    })
    .strict(),
  z.object({ type: z.literal("since"), start: isoDate }).strict(),
]);
export const sheetScheduleSchema = z
  .object({
    type: z.enum(["once", "hourly", "daily", "weekly"]).default("once"),
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .default("08:00"),
    timezone: timezoneSchema.default("UTC"),
    weekday: z.number().int().min(0).max(6).default(1),
  })
  .strict();
export const sheetTargetSchema = z
  .object({
    type: z.enum(["new", "existing"]).default("new"),
    spreadsheet_id: z
      .string()
      .regex(/^[\w-]{15,200}$/)
      .optional(),
    title: z.string().trim().min(1).max(150).default("Get MCP Ads report"),
    sheet_name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(
        (s) => !s.startsWith("__gma_") && !/[\[\]:*?\/\\]/.test(s),
        "Choose a valid tab name without the __gma_ prefix.",
      )
      .default("Data"),
    replace_existing_tab: z.boolean().default(false),
  })
  .strict();
export const sheetConfigSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    query: reportObjectSchema
      .extend({
        date_range: z
          .object({ start: isoDate, end: isoDate })
          .strict()
          .optional(),
      })
      .transform((q, ctx) => {
        const parsed = reportSchema.safeParse({
          ...q,
          date_range: q.date_range || {
            start: "1970-01-01",
            end: "1970-01-01",
          },
        });
        if (!parsed.success) {
          for (const issue of parsed.error.issues) ctx.addIssue({ ...issue });
          return z.NEVER;
        }
        const { date_range, ...report } = parsed.data;
        return report;
      })
      .optional(),
    period: sheetPeriodSchema.optional(),
    schedule: sheetScheduleSchema.prefault({}),
    target: sheetTargetSchema.prefault({}),
    google_connection_id: z.string().guid().optional(),
  })
  .strict();
export type SheetConfig = z.infer<typeof sheetConfigSchema>;
export type SheetSchedule = z.infer<typeof sheetScheduleSchema>;
export type SheetExport = {
  workspace_id?: string;
  id: string;
  org_id: string;
  created_by: string;
  revision: number;
  state: "draft" | "active" | "paused" | "archived";
  config: SheetConfig;
  destination_id: string | null;
  identity_id: string | null;
  spreadsheet_id: string | null;
  next_run_at: string | null;
  last_job_id: string | null;
  committing_until: string | null;
  commit_token?: string | null;
  created_at: string;
  updated_at: string;
  error_message: string | null;
  file_create_attempted_at?: string | null;
};
export function localDay(at: Date, timezone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return `${p.year}-${p.month}-${p.day}`;
}
const shift = (day: string, n: number) =>
  new Date(Date.parse(day + "T00:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
export function resolveSheetQuery(
  config: SheetConfig,
  now = new Date(),
): ReportQuery {
  if (!config.query)
    throw new DataError(
      "REPORT_REQUIRED",
      "Choose the source, accounts and columns.",
    );
  const period = config.period;
  if (!period)
    throw new DataError(
      "PERIOD_REQUIRED",
      "Choose a fixed date range or a rolling period.",
    );
  const today = localDay(now, config.schedule.timezone);
  const yesterday = shift(today, -1);
  const range =
    period.type === "today"
      ? { start: today, end: today }
      : period.type === "fixed"
      ? { start: period.start, end: period.end }
      : period.type === "rolling"
        ? { start: shift(yesterday, 1 - period.days), end: yesterday }
        : { start: period.start, end: yesterday };
  return reportSchema.parse({ ...config.query, date_range: range });
}
export function nextSheetRun(
  schedule: SheetSchedule,
  after = new Date(),
): string | null {
  if (schedule.type === "once") return null;
  if (schedule.type === "hourly") return new Date(after.getTime() + 3600000).toISOString();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: schedule.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const date = localDay(after, schedule.timezone),
    parts = schedule.time.split(":").map(Number),
    target = parts[0] * 60 + parts[1];
  for (let dayOffset = 0; dayOffset < 9; dayOffset++) {
    const day = shift(date, dayOffset);
    if (
      schedule.type === "weekly" &&
      new Date(day + "T12:00:00Z").getUTCDay() !== schedule.weekday
    )
      continue;
    const center = Date.parse(day + "T00:00:00Z");
    let candidate: number | null = null;
    for (
      let t = center - 14 * 3600000;
      t <= center + 38 * 3600000;
      t += 60000
    ) {
      const p = Object.fromEntries(
        formatter.formatToParts(new Date(t)).map((p) => [p.type, p.value]),
      );
      if (`${p.year}-${p.month}-${p.day}` !== day) continue;
      if (Number(p.hour) * 60 + Number(p.minute) >= target) {
        candidate = t;
        break;
      }
    }
    if (candidate !== null && candidate > after.getTime())
      return new Date(candidate).toISOString();
  }
  throw new DataError(
    "SCHEDULE_INVALID",
    "Could not resolve the next calendar run.",
  );
}
export const sheetToolSchemas = {
  get_sheet_export_options: z.object({source: sourceSchema.optional().describe("Limit the catalog to this source."), include_field_details: z.boolean().optional().describe("Include native field mappings, formats and compatibility constraints.")}).strict(),
  prepare_sheet_export: z
    .object({ request_id: z.string().guid(), config: sheetConfigSchema })
    .strict(),
  open_sheet_export: z.object({ id: z.string().guid() }).strict(),
  update_sheet_export: z
    .object({
      id: z.string().guid(),
      revision: z.number().int().positive(),
      config: sheetConfigSchema,
    })
    .strict(),
  start_sheet_export: z
    .object({
      id: z.string().guid(),
      revision: z.number().int().positive(),
      confirm: z
        .literal(true)
        .describe(
          "Confirm starting the reviewed export revision, including its selected destination and schedule.",
        ),
    })
    .strict(),
  list_sheet_exports: z.object({}).strict(),
  manage_sheet_export: z
    .object({
      id: z.string().guid(),
      revision: z.number().int().positive(),
      action: z.enum(["pause", "resume", "run", "archive"]),
      request_id: z.string().guid(),
    })
    .strict(),
} as const;
