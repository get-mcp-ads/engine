ALTER TABLE "orgs" ALTER COLUMN "plan" SET DEFAULT 'enterprise';
--> statement-breakpoint
UPDATE "orgs" SET "plan" = 'enterprise' WHERE "plan" <> 'enterprise';
