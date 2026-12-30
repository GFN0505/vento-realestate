CREATE TYPE "public"."collection_account_kind" AS ENUM('bank', 'gateway');--> statement-breakpoint
ALTER TABLE "collection_accounts" DROP CONSTRAINT "collection_accounts_nuban";--> statement-breakpoint
ALTER TABLE "collection_accounts" DROP CONSTRAINT "collection_accounts_foreign_number";--> statement-breakpoint
ALTER TABLE "collection_accounts" ALTER COLUMN "account_number" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD COLUMN "kind" "collection_account_kind" DEFAULT 'bank' NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD CONSTRAINT "collection_accounts_org_entity_id_kind_unique" UNIQUE("organization_id","entity_id","id","kind");--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD CONSTRAINT "collection_accounts_kind_shape" CHECK (case "collection_accounts"."kind"
        when 'bank' then "collection_accounts"."account_number" is not null
        else "collection_accounts"."currency" = 'NGN' and not "collection_accounts"."show_on_letters" and "collection_accounts"."account_number" is null
          and "collection_accounts"."bank_code" is null
      end);--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD CONSTRAINT "collection_accounts_nuban" CHECK ("collection_accounts"."kind" = 'gateway' or "collection_accounts"."bank_code" is null or "collection_accounts"."account_number" ~ '^[0-9]{10}$');--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD CONSTRAINT "collection_accounts_foreign_number" CHECK ("collection_accounts"."kind" = 'gateway' or "collection_accounts"."bank_code" is not null or "collection_accounts"."account_number" ~ '^[A-Z0-9]{6,34}$');