ALTER TABLE "orgs" ADD COLUMN "referred_by_org_id" uuid;
--> statement-breakpoint
ALTER TABLE "orgs" ADD CONSTRAINT "orgs_referred_by_org_id_orgs_id_fk" FOREIGN KEY ("referred_by_org_id") REFERENCES "public"."orgs"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "orgs_referred_by_idx" ON "orgs" ("referred_by_org_id");
