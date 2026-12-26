import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Client, Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// 0092 and 0093 (Finance slice 3 plan §3, §10) through the real migrator on a scratch database,
// as a deploy would run them: from 0091 with companies, books, a journal entry, owners and rules
// already there. 0092 commits mid-run for the new enum value (`COMMIT; BEGIN;`), so a failure in
// 0093 leaves the value and nothing else, and the re-run finishes the job. Never the `vento`
// database.

const DRIZZLE = resolve(import.meta.dirname, '../../drizzle')
type Journal = { entries: { idx: number; tag: string }[] }
const journal: Journal = JSON.parse(readFileSync(join(DRIZZLE, 'meta/_journal.json'), 'utf8'))

const testUrl = process.env.TEST_DATABASE_URL ?? ''
const scratchName = `vento_test_migrator_books_${process.pid}`
const scratchUrl = (() => {
  const url = new URL(testUrl)
  url.pathname = `/${scratchName}`
  return url.toString()
})()
const work = mkdtempSync(join(tmpdir(), 'vento-migrator-books-'))

function folder(name: string, last: number, edit: Record<string, (sql: string) => string> = {}) {
  const dir = join(work, name)
  cpSync(DRIZZLE, dir, { recursive: true })
  const entries = journal.entries.filter((e) => e.idx <= last)
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }))
  for (const [tag, change] of Object.entries(edit)) {
    const file = join(dir, `${tag}.sql`)
    writeFileSync(file, change(readFileSync(file, 'utf8')))
  }
  return dir
}

async function admin(statement: string) {
  const client = new Client({ connectionString: testUrl })
  await client.connect()
  try {
    await client.query(statement)
  } finally {
    await client.end()
  }
}

let pool: Pool

beforeAll(async () => {
  if (!new URL(testUrl).pathname.endsWith('_test')) throw new Error('needs the _test database')
  await admin(`DROP DATABASE IF EXISTS ${scratchName}`)
  await admin(`CREATE DATABASE ${scratchName}`)
  pool = new Pool({ connectionString: scratchUrl, max: 2 })
}, 30_000)

afterAll(async () => {
  await pool?.end()
  await admin(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`)
  rmSync(work, { recursive: true, force: true })
}, 30_000)

const rows = async <T>(text: string, params: unknown[] = []) =>
  (await pool.query(text, params)).rows as T[]
const one = async <T>(text: string, params: unknown[] = []) => (await rows<T>(text, params))[0]

const ACTION = 'finance.opening_balances.post'

/** An organization at 0091: an owner (or none), a company, and a books row. */
async function company(o: { owner: 'active' | 'removed'; started?: boolean; rule?: boolean }) {
  const org = randomUUID()
  const user = randomUUID()
  const role = randomUUID()
  const member = randomUUID()
  const entity = randomUUID()
  await pool.query(
    `insert into organizations (id, name, head_office_state) values ($1, $2, 'Lagos')`,
    [org, `Org ${org.slice(0, 8)}`],
  )
  await pool.query(`insert into users (id, name, email) values ($1, 'Owner', $2)`, [
    user,
    `${user}@test.vento.ng`,
  ])
  await pool.query(
    `insert into roles (id, organization_id, key, is_system, name, plural_name)
     values ($1, $2, 'owner', true, 'Owner', 'Owners')`,
    [role, org],
  )
  await pool.query(
    `insert into members (id, organization_id, user_id, role_id, status, removed_at)
     values ($1, $2, $3, $4, $5, ${o.owner === 'removed' ? 'now()' : 'null'})`,
    [member, org, user, role, o.owner],
  )
  await pool.query(
    `insert into entities (id, organization_id, name, type) values ($1, $2, 'Victoria Gardens Dev. Ltd', 'spv')`,
    [entity, org],
  )
  if (o.started) {
    await pool.query(
      `insert into books_settings (organization_id, entity_id, ledger_start_on, opening_sent_at,
         started_at, locked_through)
       values ($1, $2, '2026-10-31', '2026-12-01T09:00:00Z', '2026-12-02T09:00:00Z', '2026-11-30')`,
      [org, entity],
    )
  } else {
    await pool.query(
      `insert into books_settings (organization_id, entity_id, ledger_start_on) values ($1, $2, '2026-11-30')`,
      [org, entity],
    )
  }
  if (o.rule) {
    await pool.query(
      `insert into approval_rules (organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
       values ($1, $2, '5000000.00', true, $3)`,
      [org, ACTION, member],
    )
  }
  return { org, entity, member }
}

// 0093's rule only: later migrations (0100's manual journal rule) add their own beside it.
const ruleCounts = (org: string) =>
  one<{ rules: number; steps: number; roles: number; audits: number }>(
    `select
       (select count(*) from approval_rules where organization_id = $1 and action_key = $2)::int as rules,
       (select count(*) from approval_rule_steps s join approval_rules r on r.id = s.rule_id
          where s.organization_id = $1 and r.action_key = $2)::int as steps,
       (select count(*) from approval_rule_step_roles sr
          join approval_rule_steps s on s.id = sr.step_id join approval_rules r on r.id = s.rule_id
          where sr.organization_id = $1 and r.action_key = $2)::int as roles,
       (select count(*) from audit_events where organization_id = $1
          and action = 'approval_rule.created' and metadata->>'actionKey' = $2)::int as audits`,
    [org, ACTION],
  )

const state = async () => ({
  journalled: (
    await one<{ n: number }>('select count(*)::int as n from drizzle.__drizzle_migrations')
  )?.n,
  undoneCovered: (
    await one<{
      n: number
    }>(`select count(*)::int as n from pg_enum e join pg_type t on t.oid = e.enumtypid
      where t.typname = 'ledger_event' and e.enumlabel = 'undone_covered'`)
  )?.n,
  openings: (
    await one<{ t: string | null }>(`select to_regclass('public.opening_balances')::text as t`)
  )?.t,
})

describe('the real migrator, 0091 → 0093 with data', () => {
  it('keeps the enum value when 0093 fails, then finishes on the re-run with every row intact', async () => {
    const db = drizzle(pool)
    await migrate(db, { migrationsFolder: folder('to-0091', 91) })
    expect(await state()).toEqual({ journalled: 92, undoneCovered: 0, openings: null })

    const a = await company({ owner: 'active' })
    const started = await company({ owner: 'active', started: true })
    const noOwner = await company({ owner: 'removed' })
    const ruled = await company({ owner: 'active', rule: true })
    const entryId = randomUUID()
    // A posted entry in the started books, written past the guards as the old code never could
    // without lines: what matters is that the new pair check validates against it.
    const client = await pool.connect()
    try {
      // Local to the transaction, so it can't leak to the next query on this connection.
      await client.query('begin')
      await client.query('set local session_replication_role = replica')
      await client.query(
        `insert into journal_entries (id, organization_id, entity_id, number, entry_date,
           source_type, source_id, event, description, line_count)
         values ($1, $2, $3, 1, '2026-12-15', 'receipt', $4, 'recorded', 'A receipt', 2)`,
        [entryId, started.org, started.entity, randomUUID()],
      )
      await client.query('commit')
    } finally {
      client.release()
    }

    const failing = folder('failing', 93, {
      '0093_books_start_guards': (sql) =>
        `${sql}\n--> statement-breakpoint\nDO $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$;`,
    })
    await expect(migrate(db, { migrationsFolder: failing })).rejects.toThrow()
    // 0092's first statement committed (the value); everything after its BEGIN rolled back.
    expect(await state()).toEqual({ journalled: 92, undoneCovered: 1, openings: null })
    expect((await ruleCounts(a.org))?.rules).toBe(0)

    await migrate(db, { migrationsFolder: DRIZZLE })
    expect(await state()).toEqual({
      journalled: journal.entries.length,
      undoneCovered: 1,
      openings: 'opening_balances',
    })

    // The books rows are as they were, with the new columns at their defaults.
    const books = await one<Record<string, unknown>>(
      `select ledger_start_on::text, opening_sent_at, started_at, locked_through::text, vat_on_costs,
         version, catch_up_started_at, catch_up_total, catch_up_done, catch_up_through,
         catch_up_finished_at, catch_up_stopped_at, catch_up_stop
       from books_settings where organization_id = $1`,
      [started.org],
    )
    expect(books).toMatchObject({
      ledger_start_on: '2026-10-31',
      locked_through: '2026-11-30',
      vat_on_costs: 'add_to_cost',
      version: 1,
      catch_up_started_at: null,
      catch_up_total: null,
      catch_up_done: 0,
      catch_up_through: null,
      catch_up_finished_at: null,
      catch_up_stopped_at: null,
      catch_up_stop: null,
    })
    expect(books?.started_at).toEqual(new Date('2026-12-02T09:00:00Z'))
    expect(
      (
        await one<{ n: number }>(`select count(*)::int as n from journal_entries where id = $1`, [
          entryId,
        ])
      )?.n,
    ).toBe(1)
    const pair = await one<{ convalidated: boolean }>(
      `select convalidated from pg_constraint where conname = 'journal_entries_source_event'`,
    )
    expect(pair?.convalidated).toBe(true)

    // The default rule: one for each organization with an active owner and no rule; none else.
    for (const org of [a.org, started.org]) {
      expect(await ruleCounts(org)).toEqual({ rules: 1, steps: 1, roles: 1, audits: 1 })
    }
    expect((await ruleCounts(noOwner.org))?.rules).toBe(0)
    expect(await ruleCounts(ruled.org)).toEqual({ rules: 1, steps: 0, roles: 0, audits: 0 })
    const own = await one<{ min_amount: string }>(
      `select min_amount from approval_rules where organization_id = $1 and action_key = $2`,
      [ruled.org, ACTION],
    )
    expect(own?.min_amount).toBe('5000000.00')
  }, 300_000)

  it('has the guards working on the migrated database, and a second run changes nothing', async () => {
    const before = await state()
    await migrate(drizzle(pool), { migrationsFolder: DRIZZLE })
    expect(await state()).toEqual(before)
    const rules = await one<{ n: number }>(
      `select count(*)::int as n from approval_rules where action_key = $1`,
      [ACTION],
    )
    expect(rules?.n).toBe(3)
    // Round 1 for the company whose books have not started is born; for the started one it is refused.
    const open = await one<{ organization_id: string; entity_id: string }>(
      `select organization_id, entity_id from books_settings where started_at is null limit 1`,
    )
    const started = await one<{ organization_id: string; entity_id: string }>(
      `select organization_id, entity_id from books_settings where started_at is not null limit 1`,
    )
    const insert = (b: { organization_id: string; entity_id: string } | undefined) =>
      pool.query(
        `insert into opening_balances (organization_id, entity_id, round) values ($1, $2, 1)`,
        [b?.organization_id, b?.entity_id],
      )
    await insert(open)
    await expect(insert(started)).rejects.toMatchObject({
      constraint: 'opening_balances_flow',
      detail: 'round',
    })
    const triggers = await rows<{ tgname: string }>(
      `select tgname from pg_trigger where not tgisinternal
         and tgname in ('opening_balances_flow', 'opening_balances_no_truncate',
           'opening_balance_lines_draft', 'opening_balance_lines_no_truncate')
       order by 1`,
    )
    expect(triggers.map((t) => t.tgname)).toEqual([
      'opening_balance_lines_draft',
      'opening_balance_lines_no_truncate',
      'opening_balances_flow',
      'opening_balances_no_truncate',
    ])
  }, 120_000)
})
