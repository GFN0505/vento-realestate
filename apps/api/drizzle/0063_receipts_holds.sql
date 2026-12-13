CREATE TYPE "public"."receipt_hold_reason" AS ENUM('cash_limit', 'structuring', 'fx_rate');--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "hold_reason" "receipt_hold_reason";--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "request_key" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_org_request_key_unique" ON "receipts" USING btree ("organization_id","request_key") WHERE "receipts"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "receipts_org_contact_cash_day_idx" ON "receipts" USING btree ("organization_id","contact_id","received_on") WHERE "receipts"."method" = 'cash' and "receipts"."status" <> 'reversed';--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_hold_reason_with_held" CHECK (("receipts"."hold_reason" is null) = ("receipts"."held_at" is null));