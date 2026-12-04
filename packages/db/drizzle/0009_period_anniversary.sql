ALTER TABLE "usage_monthly" ADD COLUMN "period_start" integer;--> statement-breakpoint
UPDATE "usage_monthly" SET "period_start" = "yyyymm" * 100 + 1 WHERE "period_start" IS NULL;--> statement-breakpoint
ALTER TABLE "usage_monthly" ALTER COLUMN "period_start" SET NOT NULL;--> statement-breakpoint
DROP INDEX IF EXISTS "usage_monthly_org_yyyymm_idx";--> statement-breakpoint
ALTER TABLE "usage_monthly" DROP COLUMN "yyyymm";--> statement-breakpoint
CREATE UNIQUE INDEX "usage_monthly_org_period_idx" ON "usage_monthly" USING btree ("org_id","period_start");
