ALTER TABLE "sales_settings" ADD COLUMN "fx_tolerance_percent" numeric(5, 2) DEFAULT '5.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD COLUMN "hold_limit" smallint DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_fx_tolerance_range" CHECK ("sales_settings"."fx_tolerance_percent" between 0 and 100);--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_hold_limit_range" CHECK ("sales_settings"."hold_limit" between 1 and 200);