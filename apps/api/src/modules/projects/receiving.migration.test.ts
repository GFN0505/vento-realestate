import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { REJECT_REASONS } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'

// Migrations 0044 and 0045 (plan §4 PR 6). They carry no backfill and no role or rule inserts
// (nothing to rerun on a database from before PR 6), so what can go wrong at deploy is a
// non-additive statement, a guard that doesn't pin its search_path, a table left without its
// organization index or composite keys, or a new guard nobody tested. Every test database runs
// 0000–0045 in one transaction (global-setup), so 0045's use of 0044's `reject_reason` enum as
// text is checked on every run too.

const read = (name: string) =>
  readFileSync(resolve(import.meta.dirname, '../../../drizzle', name), 'utf8')
const guards = read('0045_receiving_guards.sql')
const GOODS_TABLES = ['goods_receipts', 'goods_receipt_lines', 'goods_receipt_photos']
const tableList = sql.join(
  GOODS_TABLES.map((t) => sql`${t}`),
  sql`, `,
)

/** The statements of a migration, without comments, in order. */
const statementsOf = (text: string) =>
  text
    .split('--> statement-breakpoint')
    .map((s) =>
      s
        .split('\n')
        .filter((l) => !l.trim().startsWith('--'))
        .join('\n')
        .trim(),
    )
    .filter(Boolean)

describe('migration 0045 is additive', () => {
  it('only creates functions and triggers: no data is read, moved or rewritten', () => {
    for (const statement of statementsOf(guards)) {
      expect(statement).toMatch(/^CREATE (FUNCTION|TRIGGER|CONSTRAINT TRIGGER) /)
    }
  })

  it('has no data statement in 0044 either, only the new enum, tables, keys and indexes', () => {
    for (const statement of statementsOf(read('0044_receiving.sql'))) {
      expect(statement).not.toMatch(/^(INSERT|UPDATE|DELETE|DROP|TRUNCATE) /)
    }
  })

  it('gives every guard function a pinned search_path', () =>
    withRollback(async (tx) => {
      const { rows } = await tx.execute<{ name: string; config: string[] | null }>(sql`
        select p.proname as name, p.proconfig as config
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like any (array['goods\_receipt%'])`)
      expect(rows.map((r) => r.name).sort()).toEqual([
        'goods_receipt_lines_fixed',
        'goods_receipt_lines_rate_matches',
        'goods_receipt_photos_fixed',
        'goods_receipt_photos_purpose',
        'goods_receipt_within_order',
        'goods_receipts_append_only',
        // Finance slice 8 (0108): a delivery a bill takes isn't reversed.
        'goods_receipts_not_billed',
        'goods_receipts_po_open',
      ])
      for (const r of rows) {
        expect(
          r.config?.some((c) => c.startsWith('search_path=')),
          r.name,
        ).toBe(true)
      }
    }))
})

describe('every guard 0045 raises is one the guard tests cover', () => {
  it('names exactly the constraints receiving.guards.test.ts hits', () => {
    const named = [...guards.matchAll(/CONSTRAINT = '([a-z_]+)'/g)].map((m) => m[1])
    expect([...new Set(named)].sort()).toEqual([
      'goods_receipt_lines_fixed',
      'goods_receipt_lines_rate_matches',
      'goods_receipt_photos_fixed',
      'goods_receipt_photos_purpose',
      'goods_receipt_within_order',
      'goods_receipts_append_only',
      'goods_receipts_po_open',
      'goods_receipts_vendor_matches',
    ])
  })

  it('attaches the triggers to the right tables and events', () =>
    withRollback(async (tx) => {
      const { rows } = await tx.execute<{ table: string; name: string; def: string }>(sql`
        select c.relname as table, t.tgname as name, pg_get_triggerdef(t.oid) as def
        from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where not t.tgisinternal and c.relname in (${tableList})
          and t.tgname not like 'RI_%'`)
      const byName = new Map(rows.map((r) => [r.name, r]))
      // Postgres words the events in its own order: compare them as sets.
      const events = (name: string) =>
        [
          ...(byName
            .get(name)
            ?.def.match(/(BEFORE|AFTER) ([A-Z ]+?) ON /)?.[2]
            ?.split(' OR ') ?? []),
        ].sort()
      const when = (name: string) => byName.get(name)?.def.match(/(BEFORE|AFTER)/)?.[1]
      expect(events('goods_receipts_append_only')).toEqual(['DELETE', 'UPDATE'])
      expect(events('goods_receipts_po_open')).toEqual(['INSERT'])
      expect(events('goods_receipt_lines_fixed')).toEqual(['DELETE', 'INSERT', 'UPDATE'])
      expect(events('goods_receipt_photos_fixed')).toEqual(['DELETE', 'UPDATE'])
      expect(events('goods_receipt_photos_purpose')).toEqual(['INSERT'])
      expect(events('goods_receipt_lines_rate_matches')).toEqual(['INSERT'])
      expect(events('goods_receipt_within_order')).toEqual(['INSERT'])
      expect(when('goods_receipt_within_order')).toBe('AFTER')
      expect(when('goods_receipts_po_open')).toBe('BEFORE')
      // Row triggers skip TRUNCATE, so each table has its statement trigger too.
      for (const table of GOODS_TABLES) expect(byName.has(`${table}_no_truncate`), table).toBe(true)
      expect(byName.get('project_children_writable')?.table).toBe('goods_receipts')
    }))
})

describe('the goods received tables', () => {
  it('keep one reject_reason enum with the words the app offers', () =>
    withRollback(async (tx) => {
      const { rows } = await tx.execute<{ label: string }>(sql`
        select e.enumlabel as label from pg_enum e join pg_type t on t.oid = e.enumtypid
        where t.typname = 'reject_reason' order by e.enumsortorder`)
      expect(rows.map((r) => r.label)).toEqual([...REJECT_REASONS])
    }))

  it('index organization_id first, so every list and lookup stays inside one organization', () =>
    withRollback(async (tx) => {
      const { rows } = await tx.execute<{ table: string; def: string }>(sql`
        select tablename as table, indexdef as def from pg_indexes
        where schemaname = 'public' and tablename in (${tableList})`)
      for (const table of GOODS_TABLES) {
        const own = rows.filter((r) => r.table === table).map((r) => r.def)
        expect(
          own.some((d) => /\(organization_id/.test(d)),
          table,
        ).toBe(true)
      }
    }))

  it('reference other organization-scoped tables only through composite keys that start with organization_id', () =>
    withRollback(async (tx) => {
      const { rows } = await tx.execute<{ name: string; columns: string; target: string }>(sql`
        select con.conname as name, pg_get_constraintdef(con.oid) as columns, f.relname as target
        from pg_constraint con
        join pg_class c on c.oid = con.conrelid
        join pg_class f on f.oid = con.confrelid
        where con.contype = 'f' and c.relname in (${tableList})`)
      const scoped = rows.filter((r) => !['users', 'organizations'].includes(r.target))
      expect(scoped.length).toBeGreaterThan(0)
      for (const r of scoped) expect(r.columns, r.name).toMatch(/FOREIGN KEY \(organization_id,/)
    }))

  it('hold money as numeric(14,2) beside a currency of NGN, and quantities to three places', () =>
    withRollback(async (tx) => {
      const { rows } = await tx.execute<{ table: string; column: string; type: string }>(sql`
        select table_name as table, column_name as column,
          data_type || coalesce('(' || numeric_precision || ',' || numeric_scale || ')', '') as type
        from information_schema.columns
        where table_schema = 'public' and table_name in (${tableList})
          and column_name in ('rate', 'value', 'quantity_accepted', 'quantity_rejected', 'currency')`)
      const typeOf = (table: string, column: string) =>
        rows.find((r) => r.table === table && r.column === column)?.type
      expect(typeOf('goods_receipt_lines', 'rate')).toBe('numeric(14,2)')
      expect(typeOf('goods_receipt_lines', 'value')).toBe('numeric(14,2)')
      expect(typeOf('goods_receipt_lines', 'quantity_accepted')).toBe('numeric(14,3)')
      expect(typeOf('goods_receipt_lines', 'quantity_rejected')).toBe('numeric(14,3)')
      expect(typeOf('goods_receipts', 'currency')).toBe('character')
    }))
})
