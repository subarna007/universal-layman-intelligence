CREATE TABLE `history` (
	`anon_id` text NOT NULL,
	`report_id` text NOT NULL,
	`viewed_at` integer NOT NULL,
	PRIMARY KEY(`anon_id`, `report_id`),
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `history_anon_viewed_idx` ON `history` (`anon_id`,`viewed_at`);--> statement-breakpoint
CREATE TABLE `reports` (
	`id` text PRIMARY KEY NOT NULL,
	`url_hash` text NOT NULL,
	`normalized_url` text NOT NULL,
	`original_url` text NOT NULL,
	`source_kind` text NOT NULL,
	`title` text NOT NULL,
	`author` text,
	`thumbnail_url` text,
	`duration_sec` integer,
	`status` text NOT NULL,
	`report` text,
	`schema_version` integer NOT NULL,
	`model_id` text NOT NULL,
	`ingest_mode` text,
	`tokens_in` integer,
	`tokens_out` integer,
	`error_code` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reports_url_hash_unique` ON `reports` (`url_hash`);--> statement-breakpoint
CREATE INDEX `reports_created_idx` ON `reports` (`created_at`);--> statement-breakpoint
CREATE INDEX `reports_kind_idx` ON `reports` (`source_kind`);--> statement-breakpoint
CREATE TABLE `search_cache` (
	`key` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`query` text NOT NULL,
	`result` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `search_cache_expires_idx` ON `search_cache` (`expires_at`);