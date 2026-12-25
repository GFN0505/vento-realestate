-- Finance slice 4 PR 1 (plan §3 `0095`, decision 0070): every balance the ledger views read
-- (opening, closing, per day, the trial balance's grouped pass, bank balances) sums debit, credit
-- and currency_amount over (organization, company, account, date). Rebuilding the index with
-- those columns INCLUDEd makes each sum an index-only scan; journal_lines is append-only, so the
-- visibility map stays all-visible after vacuum. One index replaces the other, so the hottest
-- insert path keeps one, under the same name the Drizzle schema declares (drizzle-orm can't
-- express INCLUDE).
--
-- Safety (docs/RUNBOOK.md, "Ledger covering index"): this builds inside the migrator's
-- transaction, so it blocks inserts into journal_lines (every posting) while it runs. Above about
-- 1M lines devops builds `journal_lines_account_date_cover` CONCURRENTLY by hand first and checks
-- it is valid; this then only renames it. A concurrent build that failed leaves an INVALID index
-- behind, which `if not exists` would wrongly keep: it is dropped and rebuilt here instead. The
-- lock timeout makes a deploy fail fast rather than queue every posting behind a long lock.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
DO $$
DECLARE
  valid boolean;
BEGIN
  SELECT i.indisvalid INTO valid
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relname = 'journal_lines_account_date_cover' AND n.nspname = current_schema();
  IF valid IS NOT TRUE THEN
    -- Missing (the usual case) or left INVALID by a failed concurrent build.
    DROP INDEX IF EXISTS journal_lines_account_date_cover;
    CREATE INDEX journal_lines_account_date_cover
      ON journal_lines USING btree (organization_id, entity_id, account_id, entry_date)
      INCLUDE (debit, credit, currency_amount);
  END IF;
END $$;--> statement-breakpoint
DROP INDEX IF EXISTS "journal_lines_account_date_idx";--> statement-breakpoint
ALTER INDEX "journal_lines_account_date_cover" RENAME TO "journal_lines_account_date_idx";--> statement-breakpoint
-- The migrator runs every pending migration in one transaction: later ones keep the usual timeout.
SET LOCAL lock_timeout TO DEFAULT;
