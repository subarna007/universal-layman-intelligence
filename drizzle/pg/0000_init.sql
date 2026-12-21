CREATE TABLE "history" (
	"anon_id" text NOT NULL,
	"report_id" text NOT NULL,
	"viewed_at" bigint NOT NULL,
	CONSTRAINT "history_anon_id_report_id_pk" PRIMARY KEY("anon_id","report_id")
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" text PRIMARY KEY NOT NULL,
	"url_hash" text NOT NULL,
	"normalized_url" text NOT NULL,
	"original_url" text NOT NULL,
	"source_kind" text NOT NULL,
	"title" text NOT NULL,
	"author" text,
	"thumbnail_url" text,
	"duration_sec" integer,
	"status" text NOT NULL,
	"report" jsonb,
	"schema_version" integer NOT NULL,
	"model_id" text NOT NULL,
	"ingest_mode" text,
	"tokens_in" integer,
	"tokens_out" integer,
	"error_code" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "reports_url_hash_unique" UNIQUE("url_hash")
);
--> statement-breakpoint
CREATE TABLE "search_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"query" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "history" ADD CONSTRAINT "history_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "history_anon_viewed_idx" ON "history" USING btree ("anon_id","viewed_at");--> statement-breakpoint
CREATE INDEX "reports_created_idx" ON "reports" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "reports_kind_idx" ON "reports" USING btree ("source_kind");--> statement-breakpoint
CREATE INDEX "search_cache_expires_idx" ON "search_cache" USING btree ("expires_at");