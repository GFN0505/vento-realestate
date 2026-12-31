import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { pgErrorCode } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { lineOf, settlementOf, settlementsOf, settlementsWorld } from './settlements.test-world'

// 0129's guards on Paystack settlements (Finance slice 13 plan §3, §9 "Database guards"), by raw
// SQL as a forgotten path or a hand-written statement would try it. The services check first;
// these are the backstop.

const T = { timeout: 120_000 }

async function refusal(tx: DbOrTx, statement: SQL) {
  try {
    await tx.transaction((s) => s.execute(statement))
    return null
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string } }).cause
    return { code: pgErrorCode(error), constraint: cause?.constraint }
  }
}

async function stored(tx: DbOrTx) {
  const w = await settlementsWorld(tx)
  const a = await w.paid('500000.00')
  const s = settlementOf('497700.00')
  await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(a)]] } })
  const [row] = await settlementsOf(tx, w.org.id)
  if (!row) throw new Error('nothing stored')
  return { w, row }
}

describe('a stored settlement', T, () => {
  it('can’t be changed, deleted or truncated; it is explained once', () =>
    withRollback(async (tx) => {
      const { w, row } = await stored(tx)
      const kept = { code: '23514', constraint: 'paystack_settlements_kept' }
      expect(
        await refusal(
          tx,
          sql`update paystack_settlements set effective_amount = 499700
          where id = ${row.id}`,
        ),
      ).toEqual(kept)
      expect(
        await refusal(
          tx,
          sql`update paystack_settlements set "check" = 'agrees' where id = ${row.id}`,
        ),
      ).toEqual(kept)
      expect(await refusal(tx, sql`delete from paystack_settlements where id = ${row.id}`)).toEqual(
        kept,
      )
      // Read from pg_trigger: running TRUNCATE locks out test files running in parallel.
      expect(await truncateGuardedTables(tx)).toContain('paystack_settlements')
      const explain = sql`update paystack_settlements set explained_note = 'Paystack refunded a buyer',
        explained_by_user_id = ${w.tunde.user.id}, explained_at = now() where id = ${row.id}`
      expect(await refusal(tx, explain)).toBeNull()
      expect(
        await refusal(
          tx,
          sql`update paystack_settlements set explained_note = 'Another reason'
          where id = ${row.id}`,
        ),
      ).toEqual(kept)
    }))
})

describe('a settled transaction', T, () => {
  it('keeps its settlement and fee once set', () =>
    withRollback(async (tx) => {
      const { w, row } = await stored(tx)
      const kept = { code: '23514', constraint: 'paystack_transactions_kept' }
      expect(
        await refusal(
          tx,
          sql`update paystack_transactions set settlement_id = null
          where organization_id = ${w.org.id}`,
        ),
      ).toEqual(kept)
      expect(
        await refusal(
          tx,
          sql`update paystack_transactions set fees = 1
          where organization_id = ${w.org.id}`,
        ),
      ).toEqual(kept)
      expect(
        await refusal(tx, sql`delete from paystack_transactions where settlement_id = ${row.id}`),
      ).toEqual(kept)
    }))

  it('is paid out only by a settlement of its own Paystack account', () =>
    withRollback(async (tx) => {
      const a = await stored(tx)
      const b = await settlementsWorld(tx)
      await b.paid('1000.00')
      expect(
        await refusal(
          tx,
          sql`update paystack_transactions set settlement_id = ${a.row.id}
          where organization_id = ${b.org.id}`,
        ),
      ).toEqual({ code: '23514', constraint: 'paystack_settlement_link' })
      // A settlement claiming another Paystack account of the same connection can't be stored:
      // its lineage is part of the connection's key.
      const other = await refusal(
        tx,
        sql`insert into paystack_settlements (organization_id, entity_id,
            connection_id, account_ref, mode, paystack_id, currency, total_processed, total_fees,
            total_amount, effective_amount, settled_on, bank_account_id, gateway_account_id,
            payments, expected, difference, "check")
          select organization_id, entity_id, connection_id, gen_random_uuid(), mode,
            'by-hand', 'NGN', 1, 0, 1, 1, settled_on, bank_account_id, gateway_account_id, 1, 1, 0,
            'agrees'::paystack_settlement_check
          from paystack_settlements where id = ${a.row.id}`,
      )
      expect(other).toEqual({ code: '23503', constraint: 'paystack_settlements_connection_fk' })
    }))
})

describe('journal entries', T, () => {
  it('take the two new source events (0129 re-adds the check with them)', () =>
    withRollback(async (tx) => {
      const r = await tx.execute<{ def: string; validated: boolean }>(sql`
        select pg_get_constraintdef(oid) as def, convalidated as validated from pg_constraint
        where conname = 'journal_entries_source_event'`)
      expect(r.rows[0]?.validated).toBe(true)
      expect(r.rows[0]?.def).toContain(
        "((source_type)::text = 'paystack_transaction'::text) AND ((event)::text = 'fee'::text)",
      )
      expect(r.rows[0]?.def).toContain(
        "((source_type)::text = 'paystack_settlement'::text) AND ((event)::text = 'settled'::text)",
      )
    }))
})
