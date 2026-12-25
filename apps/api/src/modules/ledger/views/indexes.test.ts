import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'

// Migrations 0094 and 0095 (Finance slice 4 plan §3, §9 "Migrations"): one valid covering index
// on the account's lines under the name the Drizzle schema declares, and the journals' source
// index. Catalog checks only, so nothing here depends on table statistics; that the planner picks
// the index-only scan is proved on a vacuumed copy (indexes.adversarial.test.ts) and at size
// (journals.perf.test.ts).

describe('ledger read indexes', { timeout: 120_000 }, () => {
  it('leaves one valid journal_lines_account_date_idx, covering debit, credit and currency amount', () =>
    withRollback(async (tx) => {
      const result = await tx.execute<{ name: string; valid: boolean; def: string }>(sql`
        select c.relname as name, i.indisvalid as valid, pg_get_indexdef(i.indexrelid) as def
        from pg_index i join pg_class c on c.oid = i.indexrelid
        where i.indrelid = 'public.journal_lines'::regclass
          and pg_get_indexdef(i.indexrelid)
            like '%(organization_id, entity_id, account_id, entry_date)%'
      `)
      expect(result.rows).toEqual([
        {
          name: 'journal_lines_account_date_idx',
          valid: true,
          def: expect.stringContaining('INCLUDE (debit, credit, currency_amount)'),
        },
      ])
    }))

  it('adds a valid journal_entries_source_idx on company, source, date and number', () =>
    withRollback(async (tx) => {
      const result = await tx.execute<{ valid: boolean; def: string }>(sql`
        select i.indisvalid as valid, pg_get_indexdef(i.indexrelid) as def
        from pg_index i join pg_class c on c.oid = i.indexrelid
        where c.relname = 'journal_entries_source_idx'
      `)
      expect(result.rows).toEqual([
        {
          valid: true,
          def: expect.stringContaining(
            '(organization_id, entity_id, source_type, entry_date, number)',
          ),
        },
      ])
    }))
})
