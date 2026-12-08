import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createOrganization, createParcel } from '@/test/factories'
import type { DbOrTx } from './client'
import { parcels } from './schema'

// Migration 0048 (Sales plan §3, risk 7), run on the state it was written for: the six-value
// parcel status enum of 0020–0047, rebuilt inside the test's transaction (DDL rolls back).

const statements = readFileSync(
  resolve(import.meta.dirname, '../../drizzle/0048_parcel_status_retire.sql'),
  'utf8',
)
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter(Boolean)

/** Puts the enum back as it was before 0048: four statuses plus the two retired ones. */
async function beforeRetire(tx: DbOrTx): Promise<void> {
  await tx.execute(
    sql.raw(`
    ALTER TABLE parcels ALTER COLUMN status DROP DEFAULT;
    ALTER TABLE parcels ALTER COLUMN status SET DATA TYPE text;
    DROP TYPE parcel_status;
    CREATE TYPE parcel_status AS ENUM ('prospect', 'under_acquisition', 'acquired', 'titled',
      'in_development', 'sold_out');
    ALTER TABLE parcels ALTER COLUMN status SET DATA TYPE parcel_status USING status::parcel_status;
    ALTER TABLE parcels ALTER COLUMN status SET DEFAULT 'under_acquisition'::parcel_status;`),
  )
}

async function run(tx: DbOrTx): Promise<void> {
  for (const statement of statements) await tx.execute(sql.raw(statement))
}

const enumValues = async (tx: DbOrTx) =>
  (
    await tx.execute<{ v: string }>(sql`select unnest(enum_range(null::parcel_status))::text as v`)
  ).rows.map((r) => r.v)

describe('migration 0048: parcel statuses retired', () => {
  it('refuses, changing nothing, while a parcel holds sold_out', () =>
    withRollback(async (tx) => {
      await beforeRetire(tx)
      const org = await createOrganization(tx)
      const parcel = await createParcel(tx, org)
      await tx.execute(sql`update parcels set status = 'sold_out' where id = ${parcel.id}`)
      const error = await tx.transaction((inner) => run(inner)).catch((e: unknown) => e)
      expect(isGuardViolation(error, 'parcel_status_retired')).toBe(true)
      expect(await enumValues(tx)).toContain('sold_out')
    }))

  it('refuses while a parcel holds in_development', () =>
    withRollback(async (tx) => {
      await beforeRetire(tx)
      const org = await createOrganization(tx)
      const parcel = await createParcel(tx, org)
      await tx.execute(sql`update parcels set status = 'in_development' where id = ${parcel.id}`)
      const error = await tx.transaction((inner) => run(inner)).catch((e: unknown) => e)
      expect(isGuardViolation(error, 'parcel_status_retired')).toBe(true)
    }))

  it('converts cleanly without one, keeping every status and the default', () =>
    withRollback(async (tx) => {
      await beforeRetire(tx)
      const org = await createOrganization(tx)
      const titled = await createParcel(tx, org, { status: 'titled' })
      await run(tx)
      expect(await enumValues(tx)).toEqual(['prospect', 'under_acquisition', 'acquired', 'titled'])
      const [row] = await tx.select().from(parcels).where(eq(parcels.id, titled.id))
      expect(row?.status).toBe('titled')
      const [column] = (
        await tx.execute<{
          d: string
        }>(sql`select column_default as d from information_schema.columns
          where table_name = 'parcels' and column_name = 'status'`)
      ).rows
      expect(column?.d).toBe("'under_acquisition'::parcel_status")
      const [{ n } = { n: 0 }] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_indexes where indexname = 'parcels_org_status_idx'`,
        )
      ).rows
      expect(n).toBe(1)
    }))
})
