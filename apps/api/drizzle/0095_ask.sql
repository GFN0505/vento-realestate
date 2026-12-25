CREATE TYPE "public"."ask_answer_kind" AS ENUM('answered', 'cannot_change', 'unclear', 'not_available', 'no_help');--> statement-breakpoint
CREATE TYPE "public"."ask_failure" AS ENUM('timeout', 'rate_limited', 'api_error', 'refusal', 'invalid_output', 'no_model');--> statement-breakpoint
CREATE TYPE "public"."ask_outcome" AS ENUM('answered', 'refused', 'failed');--> statement-breakpoint
CREATE TABLE "ask_conversations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"question_count" smallint DEFAULT 0 NOT NULL,
	"last_asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ask_conversations_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "ask_conversations_org_id_member_unique" UNIQUE("organization_id","id","member_id"),
	CONSTRAINT "ask_conversations_question_count_range" CHECK ("ask_conversations"."question_count" between 0 and 10)
);
--> statement-breakpoint
CREATE TABLE "ask_questions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"position" smallint,
	"question" text,
	"question_erased_at" timestamp with time zone,
	"answer" jsonb,
	"page_key" text NOT NULL,
	"kind" "ask_answer_kind",
	"outcome" "ask_outcome",
	"failure" "ask_failure",
	"model" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"rounds" smallint DEFAULT 0 NOT NULL,
	"tool_calls" smallint DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ask_questions_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "ask_questions_conversation_position_unique" UNIQUE("conversation_id","position"),
	CONSTRAINT "ask_questions_position_positive" CHECK ("ask_questions"."position" is null or "ask_questions"."position" >= 1),
	CONSTRAINT "ask_questions_failed_frees_position" CHECK (("ask_questions"."outcome" is not distinct from 'failed') = ("ask_questions"."position" is null)),
	CONSTRAINT "ask_questions_question_length" CHECK ("ask_questions"."question" is null or char_length("ask_questions"."question") between 1 and 500),
	CONSTRAINT "ask_questions_question_or_erased" CHECK ("ask_questions"."question" is not null or "ask_questions"."question_erased_at" is not null),
	CONSTRAINT "ask_questions_failed_has_failure" CHECK (("ask_questions"."outcome" is not distinct from 'failed') = ("ask_questions"."failure" is not null)),
	CONSTRAINT "ask_questions_kind_matches_outcome" CHECK (case
        when "ask_questions"."outcome" = 'answered' then "ask_questions"."kind" in ('answered', 'unclear')
        when "ask_questions"."outcome" = 'refused' then "ask_questions"."kind" in ('cannot_change', 'not_available', 'no_help')
        else "ask_questions"."kind" is null
      end),
	CONSTRAINT "ask_questions_metering_non_negative" CHECK ("ask_questions"."input_tokens" >= 0 and "ask_questions"."output_tokens" >= 0 and "ask_questions"."cache_read_tokens" >= 0
        and "ask_questions"."cache_write_tokens" >= 0 and "ask_questions"."rounds" >= 0 and "ask_questions"."tool_calls" >= 0
        and ("ask_questions"."duration_ms" is null or "ask_questions"."duration_ms" >= 0))
);
--> statement-breakpoint
ALTER TABLE "ask_conversations" ADD CONSTRAINT "ask_conversations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ask_conversations" ADD CONSTRAINT "ask_conversations_member_fk" FOREIGN KEY ("organization_id","member_id") REFERENCES "public"."members"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ask_questions" ADD CONSTRAINT "ask_questions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ask_questions" ADD CONSTRAINT "ask_questions_conversation_fk" FOREIGN KEY ("organization_id","conversation_id","member_id") REFERENCES "public"."ask_conversations"("organization_id","id","member_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ask_questions" ADD CONSTRAINT "ask_questions_member_fk" FOREIGN KEY ("organization_id","member_id") REFERENCES "public"."members"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ask_conversations_member_latest_idx" ON "ask_conversations" USING btree ("organization_id","member_id","last_asked_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ask_questions_member_idx" ON "ask_questions" USING btree ("organization_id","member_id");--> statement-breakpoint
CREATE INDEX "ask_questions_org_created_idx" ON "ask_questions" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "ask_questions_in_progress_created_idx" ON "ask_questions" USING btree ("created_at") WHERE "ask_questions"."outcome" is null;--> statement-breakpoint
CREATE INDEX "ask_questions_unerased_created_idx" ON "ask_questions" USING btree ("created_at") WHERE "ask_questions"."question_erased_at" is null;