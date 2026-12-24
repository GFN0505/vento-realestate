CREATE TABLE "books_settings" (
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"ledger_start_on" date,
	"opening_sent_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"locked_through" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "books_settings_pk" PRIMARY KEY("organization_id","entity_id"),
	CONSTRAINT "books_settings_started" CHECK ("books_settings"."started_at" is null or ("books_settings"."ledger_start_on" is not null and "books_settings"."opening_sent_at" is not null)),
	CONSTRAINT "books_settings_sent" CHECK ("books_settings"."opening_sent_at" is null or "books_settings"."ledger_start_on" is not null),
	CONSTRAINT "books_settings_locked" CHECK ("books_settings"."locked_through" is null or ("books_settings"."started_at" is not null
        and "books_settings"."locked_through" >= "books_settings"."ledger_start_on"
        and "books_settings"."locked_through" = (date_trunc('month', "books_settings"."locked_through") + interval '1 month - 1 day')::date))
);
--> statement-breakpoint
CREATE TABLE "entity_record_counters" (
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"last_value" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_record_counters_pk" PRIMARY KEY("organization_id","entity_id","kind"),
	CONSTRAINT "entity_record_counters_positive" CHECK ("entity_record_counters"."last_value" >= 0),
	CONSTRAINT "entity_record_counters_kind" CHECK ("entity_record_counters"."kind" in ('journal_entry', 'vendor_bill', 'wht_credit_note'))
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"entry_date" date NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source_type" "ledger_source" NOT NULL,
	"source_id" uuid NOT NULL,
	"event" "ledger_event" NOT NULL,
	"description" text NOT NULL,
	"reverses_entry_id" uuid,
	"reason" text,
	"posted_by_user_id" uuid,
	"approval_request_id" uuid,
	"line_count" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "journal_entries_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "journal_entries_org_entity_id_date_unique" UNIQUE("organization_id","entity_id","id","entry_date"),
	CONSTRAINT "journal_entries_number_unique" UNIQUE("organization_id","entity_id","number"),
	CONSTRAINT "journal_entries_key_unique" UNIQUE("organization_id","source_type","source_id","event"),
	CONSTRAINT "journal_entries_number_positive" CHECK ("journal_entries"."number" >= 1),
	CONSTRAINT "journal_entries_line_count" CHECK ("journal_entries"."line_count" >= 2),
	CONSTRAINT "journal_entries_description" CHECK (char_length("journal_entries"."description") between 1 and 200),
	CONSTRAINT "journal_entries_reason" CHECK ("journal_entries"."reason" is null or char_length("journal_entries"."reason") between 3 and 500),
	CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'))),
	CONSTRAINT "journal_entries_mirror_names_original" CHECK (("journal_entries"."event"::text in ('reversed', 'undone')) = ("journal_entries"."reverses_entry_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"entry_date" date NOT NULL,
	"position" smallint NOT NULL,
	"account_id" uuid NOT NULL,
	"debit" numeric(14, 2) DEFAULT '0' NOT NULL,
	"credit" numeric(14, 2) DEFAULT '0' NOT NULL,
	"currency" char(3) NOT NULL,
	"currency_amount" numeric(14, 2) NOT NULL,
	"fx_rate" numeric(18, 6),
	"fx_rate_source" "fx_rate_source",
	"fx_rate_date" date,
	"project_id" uuid,
	"phase_id" uuid,
	"subscription_id" uuid,
	"contact_id" uuid,
	"counterparty_entity_id" uuid,
	"collection_account_id" uuid,
	"memo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "journal_lines_position_unique" UNIQUE("entry_id","position"),
	CONSTRAINT "journal_lines_position" CHECK ("journal_lines"."position" >= 1),
	CONSTRAINT "journal_lines_one_side" CHECK ("journal_lines"."debit" <> 'NaN' and "journal_lines"."credit" <> 'NaN' and "journal_lines"."currency_amount" <> 'NaN'
        and (("journal_lines"."debit" > 0 and "journal_lines"."credit" = 0) or ("journal_lines"."credit" > 0 and "journal_lines"."debit" = 0))),
	CONSTRAINT "journal_lines_currency" CHECK ("journal_lines"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "journal_lines_fx_together" CHECK (("journal_lines"."fx_rate" is null) = ("journal_lines"."fx_rate_source" is null)
        and ("journal_lines"."fx_rate" is null) = ("journal_lines"."fx_rate_date" is null)
        and ("journal_lines"."fx_rate" is null or ("journal_lines"."fx_rate" <> 'NaN' and "journal_lines"."fx_rate" > 0))),
	CONSTRAINT "journal_lines_amounts" CHECK (case when "journal_lines"."currency" = 'NGN'
          then "journal_lines"."fx_rate" is null and "journal_lines"."currency_amount" = "journal_lines"."debit" - "journal_lines"."credit"
          else "journal_lines"."fx_rate" is not null and ("journal_lines"."currency_amount" = 0
            or (sign("journal_lines"."currency_amount") = sign("journal_lines"."debit" - "journal_lines"."credit")
              and "journal_lines"."debit" + "journal_lines"."credit" = round(abs("journal_lines"."currency_amount") * "journal_lines"."fx_rate", 2)))
        end),
	CONSTRAINT "journal_lines_phase_project" CHECK ("journal_lines"."phase_id" is null or "journal_lines"."project_id" is not null),
	CONSTRAINT "journal_lines_counterparty_other" CHECK ("journal_lines"."counterparty_entity_id" is distinct from "journal_lines"."entity_id"),
	CONSTRAINT "journal_lines_memo" CHECK ("journal_lines"."memo" is null or char_length("journal_lines"."memo") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "ledger_account_companies" (
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"switched_off_at" timestamp with time zone,
	"switched_off_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_account_companies_pk" PRIMARY KEY("organization_id","entity_id","account_id"),
	CONSTRAINT "ledger_account_companies_switched_pair" CHECK (("ledger_account_companies"."switched_off_at" is null) = ("ledger_account_companies"."switched_off_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"class" "ledger_account_class" NOT NULL,
	"subtype" "ledger_account_subtype" NOT NULL,
	"parent_id" uuid,
	"is_control" boolean DEFAULT false NOT NULL,
	"revalues" boolean DEFAULT false NOT NULL,
	"currency" char(3),
	"required_dimensions" "ledger_dimension"[] DEFAULT '{}'::ledger_dimension[] NOT NULL,
	"entity_id" uuid,
	"collection_account_id" uuid,
	"bank_currency" char(3) GENERATED ALWAYS AS (case when collection_account_id is not null then coalesce(currency, 'NGN') end) STORED,
	"from_template" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_accounts_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "ledger_accounts_org_code_unique" UNIQUE("organization_id","code"),
	CONSTRAINT "ledger_accounts_code" CHECK ("ledger_accounts"."code" ~ '^[0-9]{4}(-[0-9]{2,3})?$'),
	CONSTRAINT "ledger_accounts_code_class" CHECK ((left("ledger_accounts"."code", 1), "ledger_accounts"."class"::text) in (('1', 'asset'), ('2', 'liability'), ('3', 'equity'), ('4', 'income'), ('5', 'expense'), ('6', 'expense'), ('7', 'expense'), ('8', 'expense'))),
	CONSTRAINT "ledger_accounts_name" CHECK (char_length("ledger_accounts"."name") between 2 and 80),
	CONSTRAINT "ledger_accounts_class_subtype" CHECK (("ledger_accounts"."class"::text, "ledger_accounts"."subtype"::text) in (('asset', 'bank'), ('asset', 'cash'), ('asset', 'clearing'), ('asset', 'prepayment'), ('asset', 'tax_receivable'), ('asset', 'land_held'), ('asset', 'property_under_development'), ('asset', 'completed_property'), ('asset', 'fixed_asset'), ('asset', 'intercompany_receivable'), ('liability', 'payable'), ('liability', 'accrual'), ('liability', 'goods_not_billed'), ('liability', 'retention'), ('liability', 'contract_liability'), ('liability', 'refund_liability'), ('liability', 'suspense'), ('liability', 'tax_payable'), ('liability', 'payroll_payable'), ('liability', 'loan'), ('liability', 'intercompany_payable'), ('equity', 'equity_capital'), ('equity', 'retained_earnings'), ('equity', 'opening_equity'), ('income', 'revenue'), ('income', 'other_income'), ('expense', 'cost_of_sales'), ('expense', 'operating_expense'), ('expense', 'finance_cost'), ('expense', 'fx'), ('expense', 'rounding'), ('expense', 'income_tax'))),
	CONSTRAINT "ledger_accounts_currency" CHECK ("ledger_accounts"."currency" is null or ("ledger_accounts"."currency" in ('NGN', 'USD', 'GBP', 'EUR') and "ledger_accounts"."currency" <> 'NGN')),
	CONSTRAINT "ledger_accounts_bank_pair" CHECK (("ledger_accounts"."entity_id" is null) = ("ledger_accounts"."collection_account_id" is null)),
	CONSTRAINT "ledger_accounts_bank_child" CHECK (("ledger_accounts"."collection_account_id" is not null) = ("ledger_accounts"."code" like '%-%')
        and ("ledger_accounts"."collection_account_id" is null or "ledger_accounts"."parent_id" is not null)
        and ("ledger_accounts"."currency" is null or "ledger_accounts"."collection_account_id" is not null)),
	CONSTRAINT "ledger_accounts_not_own_parent" CHECK ("ledger_accounts"."parent_id" is distinct from "ledger_accounts"."id"),
	CONSTRAINT "ledger_accounts_archived_pair" CHECK (("ledger_accounts"."archived_at" is null) = ("ledger_accounts"."archived_by_user_id" is null)),
	CONSTRAINT "ledger_accounts_version_positive" CHECK ("ledger_accounts"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "ledger_charts" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"template_version" smallint NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_posting_roles" (
	"organization_id" uuid NOT NULL,
	"role" "ledger_posting_role" NOT NULL,
	"account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_posting_roles_pk" PRIMARY KEY("organization_id","role")
);
--> statement-breakpoint
CREATE TABLE "posting_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"source_type" "ledger_source" NOT NULL,
	"source_id" uuid NOT NULL,
	"event" "ledger_event" NOT NULL,
	"outcome" "posting_outcome" NOT NULL,
	"entry_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "posting_links_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "posting_links_key_unique" UNIQUE("organization_id","source_type","source_id","event"),
	CONSTRAINT "posting_links_entry_iff_posted" CHECK (("posting_links"."outcome" = 'posted') = ("posting_links"."entry_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "books_settings" ADD CONSTRAINT "books_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books_settings" ADD CONSTRAINT "books_settings_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_record_counters" ADD CONSTRAINT "entity_record_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_record_counters" ADD CONSTRAINT "entity_record_counters_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_posted_by_user_id_users_id_fk" FOREIGN KEY ("posted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reverses_fk" FOREIGN KEY ("organization_id","entity_id","reverses_entry_id") REFERENCES "public"."journal_entries"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_approval_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_fk" FOREIGN KEY ("organization_id","entity_id","entry_id","entry_date") REFERENCES "public"."journal_entries"("organization_id","entity_id","id","entry_date") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_fk" FOREIGN KEY ("organization_id","entity_id","account_id") REFERENCES "public"."ledger_account_companies"("organization_id","entity_id","account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_project_fk" FOREIGN KEY ("organization_id","project_id","entity_id") REFERENCES "public"."projects"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_phase_fk" FOREIGN KEY ("organization_id","project_id","phase_id") REFERENCES "public"."project_phases"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_counterparty_fk" FOREIGN KEY ("organization_id","counterparty_entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_bank_fk" FOREIGN KEY ("organization_id","entity_id","collection_account_id","currency") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account_companies" ADD CONSTRAINT "ledger_account_companies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account_companies" ADD CONSTRAINT "ledger_account_companies_switched_off_by_user_id_users_id_fk" FOREIGN KEY ("switched_off_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account_companies" ADD CONSTRAINT "ledger_account_companies_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."ledger_accounts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account_companies" ADD CONSTRAINT "ledger_account_companies_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_parent_fk" FOREIGN KEY ("organization_id","parent_id") REFERENCES "public"."ledger_accounts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_bank_fk" FOREIGN KEY ("organization_id","entity_id","collection_account_id","bank_currency") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_charts" ADD CONSTRAINT "ledger_charts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_charts" ADD CONSTRAINT "ledger_charts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_posting_roles" ADD CONSTRAINT "ledger_posting_roles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_posting_roles" ADD CONSTRAINT "ledger_posting_roles_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."ledger_accounts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_links" ADD CONSTRAINT "posting_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_links" ADD CONSTRAINT "posting_links_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_links" ADD CONSTRAINT "posting_links_entry_fk" FOREIGN KEY ("organization_id","entity_id","entry_id") REFERENCES "public"."journal_entries"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_reverses_unique" ON "journal_entries" USING btree ("reverses_entry_id") WHERE "journal_entries"."reverses_entry_id" is not null;--> statement-breakpoint
CREATE INDEX "journal_entries_date_idx" ON "journal_entries" USING btree ("organization_id","entity_id","entry_date","number");--> statement-breakpoint
CREATE INDEX "journal_entries_posted_idx" ON "journal_entries" USING btree ("organization_id","entity_id","posted_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "journal_entries_posted_by_idx" ON "journal_entries" USING btree ("posted_by_user_id");--> statement-breakpoint
CREATE INDEX "journal_entries_approval_idx" ON "journal_entries" USING btree ("organization_id","approval_request_id");--> statement-breakpoint
CREATE INDEX "journal_lines_account_date_idx" ON "journal_lines" USING btree ("organization_id","entity_id","account_id","entry_date");--> statement-breakpoint
CREATE INDEX "journal_lines_entry_idx" ON "journal_lines" USING btree ("organization_id","entry_id");--> statement-breakpoint
CREATE INDEX "journal_lines_subscription_idx" ON "journal_lines" USING btree ("organization_id","entity_id","subscription_id") WHERE "journal_lines"."subscription_id" is not null;--> statement-breakpoint
CREATE INDEX "journal_lines_project_idx" ON "journal_lines" USING btree ("organization_id","project_id") WHERE "journal_lines"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "journal_lines_contact_idx" ON "journal_lines" USING btree ("organization_id","contact_id") WHERE "journal_lines"."contact_id" is not null;--> statement-breakpoint
CREATE INDEX "journal_lines_bank_idx" ON "journal_lines" USING btree ("organization_id","collection_account_id") WHERE "journal_lines"."collection_account_id" is not null;--> statement-breakpoint
CREATE INDEX "journal_lines_counterparty_idx" ON "journal_lines" USING btree ("organization_id","counterparty_entity_id") WHERE "journal_lines"."counterparty_entity_id" is not null;--> statement-breakpoint
CREATE INDEX "ledger_account_companies_account_idx" ON "ledger_account_companies" USING btree ("organization_id","account_id");--> statement-breakpoint
CREATE INDEX "ledger_account_companies_switched_by_idx" ON "ledger_account_companies" USING btree ("switched_off_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_bank_unique" ON "ledger_accounts" USING btree ("organization_id","collection_account_id") WHERE "ledger_accounts"."collection_account_id" is not null;--> statement-breakpoint
CREATE INDEX "ledger_accounts_class_code_idx" ON "ledger_accounts" USING btree ("organization_id","class","code");--> statement-breakpoint
CREATE INDEX "ledger_accounts_parent_idx" ON "ledger_accounts" USING btree ("organization_id","parent_id");--> statement-breakpoint
CREATE INDEX "ledger_accounts_entity_idx" ON "ledger_accounts" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE INDEX "ledger_accounts_archived_by_idx" ON "ledger_accounts" USING btree ("archived_by_user_id");--> statement-breakpoint
CREATE INDEX "ledger_accounts_created_by_idx" ON "ledger_accounts" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "ledger_posting_roles_account_idx" ON "ledger_posting_roles" USING btree ("organization_id","account_id");--> statement-breakpoint
CREATE INDEX "posting_links_entity_source_idx" ON "posting_links" USING btree ("organization_id","entity_id","source_type");--> statement-breakpoint
CREATE INDEX "posting_links_entry_idx" ON "posting_links" USING btree ("organization_id","entry_id");