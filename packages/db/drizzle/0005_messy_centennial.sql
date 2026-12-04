CREATE TABLE "rate_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"window_start" integer NOT NULL,
	"units" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "rate_windows_scope_start_idx" ON "rate_windows" USING btree ("scope","window_start");
