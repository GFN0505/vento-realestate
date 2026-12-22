CREATE TABLE "invitation_project_limits" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"invitation_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_project_limits" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitation_project_limits" ADD CONSTRAINT "invitation_project_limits_invitation_fk" FOREIGN KEY ("organization_id","invitation_id") REFERENCES "public"."invitations"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_project_limits" ADD CONSTRAINT "invitation_project_limits_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_project_limits" ADD CONSTRAINT "member_project_limits_member_fk" FOREIGN KEY ("organization_id","member_id") REFERENCES "public"."members"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_project_limits" ADD CONSTRAINT "member_project_limits_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_project_limits_unique" ON "invitation_project_limits" USING btree ("invitation_id","project_id");--> statement-breakpoint
CREATE INDEX "invitation_project_limits_org_project_idx" ON "invitation_project_limits" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "member_project_limits_unique" ON "member_project_limits" USING btree ("member_id","project_id");--> statement-breakpoint
CREATE INDEX "member_project_limits_org_project_idx" ON "member_project_limits" USING btree ("organization_id","project_id");