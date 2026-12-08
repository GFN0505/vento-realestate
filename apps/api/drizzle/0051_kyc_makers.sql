-- Sales slice 2 PR 1 review (security M1): everyone who saved KYC details since the last review,
-- so none of them verifies while someone else could. A constant default: no table rewrite.
ALTER TABLE "buyer_kyc" ADD COLUMN "maker_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;