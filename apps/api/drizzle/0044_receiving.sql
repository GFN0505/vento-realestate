CREATE TYPE "public"."reject_reason" AS ENUM('damaged', 'wrong_item', 'short', 'other');--> statement-breakpoint
CREATE TABLE "goods_receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"purchase_order_line_id" uuid NOT NULL,
	"quantity_accepted" numeric(14, 3) NOT NULL,
	"quantity_rejected" numeric(14, 3) DEFAULT '0' NOT NULL,
	"reject_reason" "reject_reason",
	"reject_note" text,
	"rate" numeric(14, 2) NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goods_receipt_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "goods_receipt_lines_receipt_po_line_unique" UNIQUE("receipt_id","purchase_order_line_id"),
	CONSTRAINT "goods_receipt_lines_quantities" CHECK ("goods_receipt_lines"."quantity_accepted" >= 0 and "goods_receipt_lines"."quantity_rejected" >= 0
        and "goods_receipt_lines"."quantity_accepted" + "goods_receipt_lines"."quantity_rejected" > 0),
	CONSTRAINT "goods_receipt_lines_reject_reason" CHECK (("goods_receipt_lines"."quantity_rejected" > 0) = ("goods_receipt_lines"."reject_reason" is not null)
        and ("goods_receipt_lines"."reject_reason" is distinct from 'other' or "goods_receipt_lines"."reject_note" is not null)
        and ("goods_receipt_lines"."reject_note" is null or ("goods_receipt_lines"."reject_reason" is not null
          and char_length("goods_receipt_lines"."reject_note") between 1 and 200))),
	CONSTRAINT "goods_receipt_lines_rate_positive" CHECK ("goods_receipt_lines"."rate" > 0),
	CONSTRAINT "goods_receipt_lines_value" CHECK ("goods_receipt_lines"."value" = round("goods_receipt_lines"."quantity_accepted" * "goods_receipt_lines"."rate", 2))
);
--> statement-breakpoint
CREATE TABLE "goods_receipt_photos" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"file_id" uuid NOT NULL,
	"thumb_file_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goods_receipt_photos_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "goods_receipt_photos_receipt_position_unique" UNIQUE("receipt_id","position"),
	CONSTRAINT "goods_receipt_photos_position" CHECK ("goods_receipt_photos"."position" between 0 and 9),
	CONSTRAINT "goods_receipt_photos_two_files" CHECK ("goods_receipt_photos"."file_id" <> "goods_receipt_photos"."thumb_file_id")
);
--> statement-breakpoint
CREATE TABLE "goods_receipts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"client_id" uuid NOT NULL,
	"received_on" date NOT NULL,
	"delivery_note_number" text,
	"signed_for_by" text NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"saved_on_device_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued" boolean DEFAULT false NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"reversed_at" timestamp with time zone,
	"reversed_by_user_id" uuid,
	"reversed_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goods_receipts_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "goods_receipts_org_po_id_unique" UNIQUE("organization_id","purchase_order_id","id"),
	CONSTRAINT "goods_receipts_org_reference_unique" UNIQUE("organization_id","reference"),
	CONSTRAINT "goods_receipts_org_client_unique" UNIQUE("organization_id","client_id"),
	CONSTRAINT "goods_receipts_reference_format" CHECK ("goods_receipts"."reference" ~ '^GRN-[0-9]{4,}$'),
	CONSTRAINT "goods_receipts_currency_ngn" CHECK ("goods_receipts"."currency" = 'NGN'),
	CONSTRAINT "goods_receipts_signed_for_length" CHECK (char_length("goods_receipts"."signed_for_by") between 2 and 80),
	CONSTRAINT "goods_receipts_delivery_note_length" CHECK ("goods_receipts"."delivery_note_number" is null or char_length("goods_receipts"."delivery_note_number") between 1 and 40),
	CONSTRAINT "goods_receipts_saved_before_received" CHECK ("goods_receipts"."saved_on_device_at" <= "goods_receipts"."received_at"),
	CONSTRAINT "goods_receipts_reversed_fields" CHECK (("goods_receipts"."reversed_at" is null) = ("goods_receipts"."reversed_by_user_id" is null)
        and ("goods_receipts"."reversed_at" is null) = ("goods_receipts"."reversed_reason" is null)
        and ("goods_receipts"."reversed_reason" is null or char_length("goods_receipts"."reversed_reason") between 3 and 300))
);
--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_org_po_id_unique" UNIQUE("organization_id","purchase_order_id","id");--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_receipt_fk" FOREIGN KEY ("organization_id","purchase_order_id","receipt_id") REFERENCES "public"."goods_receipts"("organization_id","purchase_order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_po_line_fk" FOREIGN KEY ("organization_id","purchase_order_id","purchase_order_line_id") REFERENCES "public"."purchase_order_lines"("organization_id","purchase_order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_photos" ADD CONSTRAINT "goods_receipt_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_photos" ADD CONSTRAINT "goods_receipt_photos_receipt_fk" FOREIGN KEY ("organization_id","receipt_id") REFERENCES "public"."goods_receipts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_photos" ADD CONSTRAINT "goods_receipt_photos_file_fk" FOREIGN KEY ("organization_id","file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_photos" ADD CONSTRAINT "goods_receipt_photos_thumb_file_fk" FOREIGN KEY ("organization_id","thumb_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_reversed_by_user_id_users_id_fk" FOREIGN KEY ("reversed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_po_fk" FOREIGN KEY ("organization_id","project_id","purchase_order_id") REFERENCES "public"."purchase_orders"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_project_fk" FOREIGN KEY ("organization_id","project_id","entity_id") REFERENCES "public"."projects"("organization_id","id","entity_id") ON DELETE no action ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_vendor_fk" FOREIGN KEY ("organization_id","vendor_id") REFERENCES "public"."vendor_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "goods_receipt_lines_po_line_idx" ON "goods_receipt_lines" USING btree ("organization_id","purchase_order_line_id");--> statement-breakpoint
CREATE INDEX "goods_receipt_lines_receipt_idx" ON "goods_receipt_lines" USING btree ("organization_id","receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipt_photos_file_unique" ON "goods_receipt_photos" USING btree ("file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipt_photos_thumb_file_unique" ON "goods_receipt_photos" USING btree ("thumb_file_id");--> statement-breakpoint
CREATE INDEX "goods_receipt_photos_receipt_idx" ON "goods_receipt_photos" USING btree ("organization_id","receipt_id","position");--> statement-breakpoint
CREATE INDEX "goods_receipts_po_idx" ON "goods_receipts" USING btree ("organization_id","purchase_order_id","received_on");--> statement-breakpoint
CREATE INDEX "goods_receipts_project_idx" ON "goods_receipts" USING btree ("organization_id","project_id","received_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "goods_receipts_org_received_idx" ON "goods_receipts" USING btree ("organization_id","received_on" DESC NULLS LAST,"received_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "goods_receipts_vendor_idx" ON "goods_receipts" USING btree ("organization_id","vendor_id","received_on");--> statement-breakpoint
CREATE INDEX "goods_receipts_recorded_by_idx" ON "goods_receipts" USING btree ("recorded_by_user_id");--> statement-breakpoint
CREATE INDEX "goods_receipts_reversed_by_idx" ON "goods_receipts" USING btree ("reversed_by_user_id");
