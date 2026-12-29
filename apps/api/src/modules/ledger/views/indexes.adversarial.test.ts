import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '@/db/client'

// Migration 0098 after a migrate from scratch (the global setup), with the planner left alone:
// committed, analyzed rows marked all-visible, so an index-only scan is chosen on cost, not
// forced. The rows go in a copy of journal_lines with the same indexes, in its own schema: rows
// in the real table would change its statistics under the other test files. Dropped afterwards.

const schema = `probe_${randomUUID().replaceAll('-', '')}`
const table = sql.raw(`${schema}.journal_lines`)
const org = randomUUID()
const entity = randomUUID()
const account = randomUUID()

/** The copy's index made from 0098's, found by what it covers (the copy renames indexes). */
let covering = ''

async function plan(query: ReturnType<typeof sql>) {
  const out = await db.execute<{ 'QUERY PLAN': string }>(sql`explain (analyze, costs off) ${query}`)
  return out.rows.map((r) => r['QUERY PLAN']).join('\n')
}

/**
 * Analyzes the copy and records it as all-visible, as a vacuum of a quiet ledger would. A real
 * vacuum can't promise that here: any other file's open transaction holds back the visibility map.
 */
async function analyzeAsVacuumed() {
  await db.execute(sql`vacuum analyze ${table}`)
  const out = await db.execute<{ done: boolean }>(sql`
    select pg_restore_relation_stats('schemaname', ${schema}::text, 'relname', 'journal_lines',
      'relallvisible', relpages) as done
    from pg_class where oid = ${`${schema}.journal_lines`}::regclass`)
  if (!out.rows[0]?.done) throw new Error('the copy’s visibility statistics were not set')
}

describe('0098 on a vacuumed ledger', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    await db.execute(sql.raw(`create schema ${schema}`))
    await db.execute(
      sql`create table ${table} (like public.journal_lines including defaults including indexes)`,
    )
    // Autovacuum would overwrite the statistics set below.
    await db.execute(sql`alter table ${table} set (autovacuum_enabled = false)`)
    // 40,000 lines over 100 accounts; one of them is the account asked for.
    await db.execute(sql`
      with accounts as materialized (
        select n, case when n = 0 then ${account}::uuid else uuidv7() end as id
        from generate_series(0, 99) n
      )
      insert into ${table} (organization_id, entity_id, entry_id, entry_date, position,
        account_id, debit, credit, currency, currency_amount)
      select ${org}, ${entity}, uuidv7(), date '2026-01-01' + (g % 360), 1, a.id,
        10, 0, 'NGN', 10
      from generate_series(1, 40000) g join accounts a on a.n = g % 100
    `)
    await analyzeAsVacuumed()
    const found = await db.execute<{ indexname: string }>(sql`
      select indexname from pg_indexes where schemaname = ${schema}
      and indexdef like '%INCLUDE (debit, credit, currency_amount)%'`)
    covering = found.rows[0]?.indexname ?? 'none'
  }, 120_000)

  afterAll(async () => {
    await db.execute(sql.raw(`drop schema if exists ${schema} cascade`))
  })

  it('leaves no half-built or left-over copy of the index', async () => {
    const out = await db.execute<{ name: string; valid: boolean }>(sql`
      select c.relname as name, i.indisvalid as valid from pg_index i
      join pg_class c on c.oid = i.indexrelid
      where i.indrelid = 'public.journal_lines'::regclass
        and c.relname like 'journal_lines_account_date%'
    `)
    expect(out.rows).toEqual([{ name: 'journal_lines_account_date_idx', valid: true }])
  })

  it('sums one account’s opening balance by index-only scan', async () => {
    const text = await plan(sql`
      select sum(debit - credit), sum(currency_amount) from ${table}
      where organization_id = ${org} and entity_id = ${entity} and account_id = ${account}
        and entry_date < date '2026-07-01'`)
    expect(text).toContain(`Index Only Scan using ${covering}`)
  })

  it('runs the trial balance’s grouped pass from the index for an early as-at date', async () => {
    const text = await plan(sql`
      select account_id, sum(debit - credit), sum(debit), sum(credit), sum(currency_amount)
      from ${table} where organization_id = ${org} and entity_id = ${entity}
        and entry_date <= date '2026-01-10'
      group by account_id`)
    expect(text).toContain(`Index Only Scan using ${covering}`)
  })
})
