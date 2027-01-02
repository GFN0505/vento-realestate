import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Client, Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createEntity, createOrganization } from '@/test/factories'
import * as schema from './schema'

// Finance slice 11 (plan §3, §9): 0118 and 0119 over accounts that already exist, run by the real
// migrator on a scratch database, as a deploy would.

const DRIZZLE = resolve(import.meta.dirname, '../../drizzle')
type Journal = { entries: { idx: number; tag: string }[] }
const journal: Journal = JSON.parse(readFileSync(join(DRIZZLE, 'meta/_journal.json'), 'utf8'))

const testUrl = process.env.TEST_DATABASE_URL ?? ''
const scratchName = `vento_test_kind_${process.pid}`
const scratchUrl = (() => {
  const url = new URL(testUrl)
  url.pathname = `/${scratchName}`
  return url.toString()
})()
const work = mkdtempSync(join(tmpdir(), 'vento-kind-'))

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
}, 60_000)

afterAll(async () => {
  await pool?.end()
  await admin(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`)
  rmSync(work, { recursive: true, force: true })
}, 60_000)

function upTo(last: number) {
  const dir = join(work, `to-${last}`)
  cpSync(DRIZZLE, dir, { recursive: true })
  const entries = journal.entries.filter((e) => e.idx <= last)
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }))
  return dir
}

describe('0118 and 0119 over existing accounts', () => {
  it('make every account a bank, unchanged, and keep the number rules', async () => {
    const db = drizzle({ client: pool, schema, casing: 'snake_case' })
    await migrate(db, { migrationsFolder: upTo(117) })
    const org = await createOrganization(db)
    const company = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
    const insert = (code: string | null, number: string, currency: string, more = 'false') =>
      db.execute(sql`insert into collection_accounts (organization_id, entity_id, bank_code,
        bank_name, account_name, account_number, currency, show_on_letters, created_by_user_id)
        values (${org.id}, ${company.id}, ${code}, 'Bank', 'Collections', ${number}, ${currency},
          ${sql.raw(more)}, ${org.owner.id})`)
    await insert('035', '0123456789', 'NGN', 'true')
    await insert(null, 'GB29NWBK60161331926819', 'GBP')
    await insert('057', '0987654321', 'NGN')
    await db.execute(sql`update collection_accounts set archived_at = now(),
      archived_by_user_id = ${org.owner.id} where account_number = '0987654321'`)
    // 0132 (Finance slice 14) adds the statement column map, empty on every existing account, and
    // 0141 (B7) what buyers last saw, filled on the shown ones: later migrations, not 0118/0119's.
    const read = async () =>
      (
        await db.execute<
          Record<string, unknown>
        >(sql`select to_jsonb(a) - 'kind' - 'statement_mapping' - 'last_shown_bank_name'
            - 'last_shown_account_name' - 'last_shown_account_number' - 'last_shown_currency'
            - 'last_shown_at' as row
          from collection_accounts a order by account_number`)
      ).rows
    const before = await read()

    await migrate(db, { migrationsFolder: DRIZZLE })

    expect(await read()).toEqual(before)
    const kinds = await db.execute<{ kind: string; n: number }>(
      sql`select kind::text, count(*)::int as n from collection_accounts group by kind`,
    )
    expect(kinds.rows).toEqual([{ kind: 'bank', n: 3 }])
    await expect(insert('035', '12345', 'NGN')).rejects.toMatchObject({
      cause: { constraint: 'collection_accounts_nuban' },
    })
    await expect(insert(null, 'ab', 'USD')).rejects.toMatchObject({
      cause: { constraint: 'collection_accounts_foreign_number' },
    })
  }, 180_000)
})
