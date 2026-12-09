-- Money review (9 Dec 2026): a schedule row's currency is its subscription's, and a charge row
-- points at a charge of its own subscription. The unique comes first: the new key needs it.
ALTER TABLE "subscription_charges" ADD CONSTRAINT "subscription_charges_org_subscription_id_unique" UNIQUE("organization_id","subscription_id","id");--> statement-breakpoint
ALTER TABLE "schedule_rows" DROP CONSTRAINT "schedule_rows_charge_fk";--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD CONSTRAINT "schedule_rows_subscription_currency_fk" FOREIGN KEY ("organization_id","subscription_id","currency") REFERENCES "public"."subscriptions"("organization_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD CONSTRAINT "schedule_rows_charge_fk" FOREIGN KEY ("organization_id","subscription_id","subscription_charge_id") REFERENCES "public"."subscription_charges"("organization_id","subscription_id","id") ON DELETE no action ON UPDATE no action;
