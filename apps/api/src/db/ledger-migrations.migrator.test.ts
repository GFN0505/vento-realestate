import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Client, Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// 0088 commits mid-run (`COMMIT; BEGIN;`) so 0090 can use the new enum value. That leans on how
// drizzle-orm's migrator runs: every pending migration in one transaction on one connection, a
// journal row per migration. This runs the real migrator on a scratch database, as a deploy
// would: from 0087, with 0090 made to fail, then again for real. Never the `vento` database.

const DRIZZLE = resolve(import.meta.dirname, '../../drizzle')
type Journal = { entries: { idx: number; tag: string }[] }
const journal: Journal = JSON.parse(readFileSync(join(DRIZZLE, 'meta/_journal.json'), 'utf8'))

const testUrl = process.env.TEST_DATABASE_URL ?? ''
const scratchName = `vento_test_migrator_${process.pid}`
const scratchUrl = (() => {
  const url = new URL(testUrl)
  url.pathname = `/${scratchName}`
  return url.toString()
})()
const work = mkdtempSync(join(tmpdir(), 'vento-migrator-'))

/** A copy of the migrations folder: up to `last`, with `edit` applied to a file's SQL. */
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

const one = async <T>(text: string) => (await pool.query(text)).rows[0] as T

const state = async () => ({
  journalled: (
    await one<{ n: number }>('select count(*)::int as n from drizzle.__drizzle_migrations')
  ).n,
  accounting: (
    await one<{ n: number }>(`select count(*)::int as n from pg_enum e
      join pg_type t on t.oid = e.enumtypid
      where t.typname = 'permission_module' and e.enumlabel = 'accounting'`)
  ).n,
  ledger: (await one<{ t: string | null }>(`select to_regclass('public.journal_lines')::text as t`))
    .t,
  classType: (
    await one<{ n: number }>(
      `select count(*)::int as n from pg_type where typname = 'ledger_account_class'`,
    )
  ).n,
})

describe('the real migrator, 0087 → 0090', () => {
  it('keeps only the enum value when 0090 fails, and the re-run then succeeds', async () => {
    const db = drizzle(pool)
    await migrate(db, { migrationsFolder: folder('to-0087', 87) })
    expect(await state()).toMatchObject({ journalled: 88, accounting: 0, ledger: null })

    const failing = folder('failing', 90, {
      '0090_ledger_guards': (sql) =>
        `${sql}\n--> statement-breakpoint\nDO $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$;`,
    })
    await expect(migrate(db, { migrationsFolder: failing })).rejects.toThrow()
    // 0088's first statement committed; everything after its BEGIN rolled back, unjournalled.
    expect(await state()).toEqual({ journalled: 88, accounting: 1, ledger: null, classType: 0 })

    await migrate(db, { migrationsFolder: DRIZZLE })
    expect(await state()).toEqual({
      journalled: journal.entries.length,
      accounting: 1,
      ledger: 'journal_lines',
      classType: 1,
    })
    const guards = await one<{ n: number }>(
      `select count(*)::int as n from pg_trigger where tgname = 'journal_lines_valid'`,
    )
    expect(guards.n).toBe(1)
  }, 180_000)
})
