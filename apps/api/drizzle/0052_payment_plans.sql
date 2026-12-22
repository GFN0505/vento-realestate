CREATE TABLE "payment_plan_template_projects" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_plan_template_projects_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payment_plan_template_projects_unique" UNIQUE("template_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "payment_plan_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"deposit_min_percent" numeric(5, 2) NOT NULL,
	"max_months" smallint NOT NULL,
	"price_change_percent" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"all_projects" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"retired_at" timestamp with time zone,
	"retired_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_plan_templates_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payment_plan_templates_name_length" CHECK (char_length("payment_plan_templates"."name") between 2 and 40),
	CONSTRAINT "payment_plan_templates_deposit_range" CHECK ("payment_plan_templates"."deposit_min_percent" between 1 and 100),
	CONSTRAINT "payment_plan_templates_months_range" CHECK ("payment_plan_templates"."max_months" between 0 and 120),
	CONSTRAINT "payment_plan_templates_outright" CHECK ("payment_plan_templates"."max_months" > 0 or "payment_plan_templates"."deposit_min_percent" = 100),
	CONSTRAINT "payment_plan_templates_price_change_range" CHECK ("payment_plan_templates"."price_change_percent" between -20 and 30),
	CONSTRAINT "payment_plan_templates_retired_by_only_retired" CHECK ("payment_plan_templates"."retired_by_user_id" is null or "payment_plan_templates"."retired_at" is not null),
	CONSTRAINT "payment_plan_templates_default_live" CHECK (not ("payment_plan_templates"."is_default" and "payment_plan_templates"."retired_at" is not null)),
	CONSTRAINT "payment_plan_templates_version_positive" CHECK ("payment_plan_templates"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "payment_plan_template_projects" ADD CONSTRAINT "payment_plan_template_projects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_plan_template_projects" ADD CONSTRAINT "payment_plan_template_projects_template_fk" FOREIGN KEY ("organization_id","template_id") REFERENCES "public"."payment_plan_templates"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_plan_template_projects" ADD CONSTRAINT "payment_plan_template_projects_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_plan_templates" ADD CONSTRAINT "payment_plan_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_plan_templates" ADD CONSTRAINT "payment_plan_templates_retired_by_user_id_users_id_fk" FOREIGN KEY ("retired_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_plan_templates" ADD CONSTRAINT "payment_plan_templates_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_plan_template_projects_org_project_idx" ON "payment_plan_template_projects" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_plan_templates_one_default" ON "payment_plan_templates" USING btree ("organization_id") WHERE "payment_plan_templates"."is_default" and "payment_plan_templates"."retired_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_plan_templates_live_name_unique" ON "payment_plan_templates" USING btree ("organization_id",lower("name")) WHERE "payment_plan_templates"."retired_at" is null;--> statement-breakpoint
CREATE INDEX "payment_plan_templates_org_list_idx" ON "payment_plan_templates" USING btree ("organization_id","retired_at","name");--> statement-breakpoint
CREATE INDEX "payment_plan_templates_created_by_idx" ON "payment_plan_templates" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "payment_plan_templates_retired_by_idx" ON "payment_plan_templates" USING btree ("retired_by_user_id");