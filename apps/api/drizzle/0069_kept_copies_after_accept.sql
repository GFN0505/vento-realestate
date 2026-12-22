-- Sales slice 4 PR 3 fixes (decision 0047): Accept records its kept copies of an applicant's
-- files as `copying` in its own transaction and writes the bucket only after it commits, so a
-- refused or lost Accept leaves nothing under kept/. `copied_from_file_id` marks such a copy (a
-- file a stranger sent: downloaded only, never inline). The new status is compared as text: the
-- enum value can't be used in the migration that adds it.
ALTER TYPE "public"."file_status" ADD VALUE 'copying';--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_attached_ready";--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "copied_from_file_id" uuid;--> statement-breakpoint
CREATE INDEX "files_copying_idx" ON "files" USING btree ("id") WHERE "files"."copied_from_file_id" is not null and "files"."status" <> 'ready';--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_copied_from_review" CHECK ("files"."copied_from_file_id" is null or "files"."purpose"::text = 'kyc_document');--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_copying" CHECK ("files"."status"::text <> 'copying' or ("files"."copied_from_file_id" is not null and "files"."attached_at" is not null and "files"."content_type" is not null and "files"."sha256" is not null and "files"."completed_at" is not null and "files"."upload_id" is null));--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_attached_ready" CHECK ("files"."attached_at" is null or "files"."status" = 'ready' or ("files"."status" = 'deleting' and "files"."purpose"::text = 'application_document') or "files"."status"::text = 'copying');