import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { pgErrorCode } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { scrubProviderEvent } from '../scrub'
import { processEvent } from './events'
import { moneyWorld, paystackReceipts, transactionsOf, unmatchedOf } from './money.test-world'

// 0124–0125's guards on Paystack money (Finance slice 12 plan §3, §9 "Database guards"), by raw
// SQL as a forgotten path or a hand-written statement would try it. The services check first;
// these are the backstop.

const T = { timeout: 120_000 }

async function refusal(tx: DbOrTx, statement: SQL) {
  try {
    await tx.transaction((s) => s.execute(statement))
    return null
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string; detail?: string } }).cause
    return { code: pgErrorCode(error), constraint: cause?.constraint, detail: cause?.detail }
  }
}

/** One Paystack receipt and one queued payment in Victoria. */
async function settled(tx: DbOrTx) {
  const w = await moneyWorld(tx)
  const good = w.transfer('1000.00')
  await processEvent(w.deps(w.answer(good)), w.org.id, await w.store(good))
  const lost = w.transfer('2000.00', {
    to: { customerCode: 'CUS_nobody', accountNumber: '9900000000' },
  })
  const lostEvent = await w.store(lost)
  await processEvent(w.deps(w.answer(lost)), w.org.id, lostEvent)
  const [receipt] = await paystackReceipts(tx, w.org.id)
  const txns = await transactionsOf(tx, w.org.id)
  const receipted = txns.find((t) => t.outcome === 'receipted')
  const queued = txns.find((t) => t.outcome === 'queued')
  const [unmatched] = await unmatchedOf(tx, w.org.id)
  if (!receipt || !receipted || !queued || !unmatched) throw new Error('world incomplete')
  return { w, receipt, receipted, queued, unmatched, lostEvent }
}

describe('Paystack money guards', T, () => {
  it('refuse a gateway receipt with no transaction, or on a queued one', () =>
    withRollback(async (tx) => {
      const { receipt, queued } = await settled(tx)
      const into = (txn: string | null, recorder: SQL) => sql`
        insert into receipts (organization_id, entity_id, subscription_id, contact_id, kind,
          number, received_on, amount, currency, amount_ngn, method, collection_account_id,
          status, recorded_by_user_id, paystack_transaction_id, snapshot)
        select organization_id, entity_id, subscription_id, contact_id, kind, number + 100000,
          received_on, amount, currency, amount_ngn, method, collection_account_id, status,
          ${recorder}, ${txn}::uuid, snapshot
        from receipts where id = ${receipt.id}`
      const owner = sql`(select created_by_user_id from collection_accounts
        where id = ${receipt.collection_account_id})`
      expect(await refusal(tx, into(null, owner))).toMatchObject({
        constraint: 'receipts_into_gateway',
        detail: 'account_unavailable',
      })
      // A queued transaction's account is the gateway too, so only the trigger can tell.
      expect(await refusal(tx, into(queued.id, sql`null`))).toMatchObject({
        constraint: 'receipts_into_gateway',
      })
      expect(await refusal(tx, into(null, sql`null`))).toMatchObject({ code: '23514' })
    }))

  it('refuse a Paystack transaction’s receipt into a bank account (the composite key)', () =>
    withRollback(async (tx) => {
      const { w, receipt } = await settled(tx)
      expect(
        await refusal(
          tx,
          sql`update receipts set collection_account_id = ${w.wema} where id = ${receipt.id}`,
        ),
      ).not.toBeNull()
      expect(
        await refusal(
          tx,
          sql`insert into receipts (organization_id, entity_id, subscription_id, contact_id,
            kind, number, received_on, amount, currency, amount_ngn, method,
            collection_account_id, status, recorded_by_user_id, paystack_transaction_id, snapshot)
          select organization_id, entity_id, subscription_id, contact_id, kind, number + 100000,
            received_on, amount, currency, amount_ngn, method, ${w.wema}, status,
            ${w.tunde.user.id}, paystack_transaction_id, snapshot
          from receipts where id = ${receipt.id}`,
        ),
      ).toMatchObject({ constraint: 'receipts_paystack_transaction_fk' })
    }))

  it('keep Paystack transactions as verified', () =>
    withRollback(async (tx) => {
      const { receipted } = await settled(tx)
      expect(
        await refusal(
          tx,
          sql`update paystack_transactions set amount = 1 where id = ${receipted.id}`,
        ),
      ).toMatchObject({ constraint: 'paystack_transactions_kept', detail: 'update' })
      expect(
        await refusal(tx, sql`delete from paystack_transactions where id = ${receipted.id}`),
      ).not.toBeNull()
      // TRUNCATE itself isn't run: it takes ACCESS EXCLUSIVE on receipts and the rest of the
      // cascade, deadlocking test files writing them in parallel. The triggers are checked instead.
      const triggers = await tx.execute<{ tgname: string }>(sql`select tgname from pg_trigger
        where tgname in ('paystack_transactions_no_truncate', 'unmatched_money_no_truncate')
          and tgenabled = 'O' order by tgname`)
      expect(triggers.rows.map((r) => r.tgname)).toEqual([
        'paystack_transactions_no_truncate',
        'unmatched_money_no_truncate',
      ])
    }))

  it('hold one queue row per queued transaction, none on a receipted one', () =>
    withRollback(async (tx) => {
      const { w, receipted, queued } = await settled(tx)
      const row = (txn: string) => sql`insert into unmatched_money (organization_id, entity_id,
          paystack_transaction_id, amount, currency, received_on, reason)
        values (${w.org.id}, ${w.victoria.id}, ${txn}, 1, 'NGN', current_date, 'unknown_account')`
      expect(await refusal(tx, row(queued.id))).toMatchObject({ code: '23505' })
      expect(await refusal(tx, row(receipted.id))).toMatchObject({ code: '23503' })
    }))

  it('change a queue row only by the scrub, once, and never delete it', () =>
    withRollback(async (tx) => {
      const { w, unmatched, lostEvent } = await settled(tx)
      for (const change of [
        sql`amount = 1`,
        sql`reason = 'no_open_sale'`,
        sql`payer = null`,
        sql`payer = 'Someone else'`,
      ]) {
        expect(
          await refusal(tx, sql`update unmatched_money set ${change} where id = ${unmatched.id}`),
        ).toMatchObject({ constraint: 'unmatched_money_kept', detail: 'update' })
      }
      expect(
        await refusal(tx, sql`delete from unmatched_money where id = ${unmatched.id}`),
      ).toMatchObject({ constraint: 'unmatched_money_kept', detail: 'delete' })
      expect(await scrubProviderEvent(tx, w.org.id, lostEvent, SYSTEM_ACTOR)).toBe(true)
      const [after] = await unmatchedOf(tx, w.org.id)
      expect(after).toMatchObject({ payer: null, amount: '2000.00', reason: 'unknown_account' })
      expect(
        await refusal(
          tx,
          sql`update unmatched_money set payer = 'Back' where id = ${unmatched.id}`,
        ),
      ).toMatchObject({ constraint: 'unmatched_money_kept' })
    }))

  it('move provider events only forward, final once processed', () =>
    withRollback(async (tx) => {
      const { lostEvent } = await settled(tx)
      for (const change of [
        sql`status = 'received'`,
        sql`status = 'failed'`,
        sql`attempts = attempts + 1`,
        sql`processed_at = null`,
      ]) {
        expect(
          await refusal(tx, sql`update provider_events set ${change} where id = ${lostEvent}`),
        ).toMatchObject({ constraint: 'provider_events_flow' })
      }
      const w2 = await moneyWorld(tx)
      const fresh = await w2.store(w2.transfer('1.00'))
      expect(
        await refusal(tx, sql`update provider_events set status = 'verified' where id = ${fresh}`),
      ).toMatchObject({ constraint: 'provider_events_flow', detail: 'processed_at' })
      await tx.execute(sql`update provider_events set attempts = 3 where id = ${fresh}`)
      expect(
        await refusal(tx, sql`update provider_events set attempts = 0 where id = ${fresh}`),
      ).toMatchObject({ constraint: 'provider_events_flow', detail: 'attempts' })
      await tx.execute(sql`update provider_events set status = 'failed' where id = ${fresh}`)
      await tx.execute(sql`update provider_events set attempts = 0 where id = ${fresh}`)
    }))

  it('take unmatched_money only with received in the journal pair check', () =>
    withRollback(async (tx) => {
      const { w } = await settled(tx)
      const e = await tx.execute<{ id: string }>(sql`select id from journal_entries
        where organization_id = ${w.org.id} and source_type = 'unmatched_money'`)
      const id = e.rows[0]?.id
      expect(id).toBeTruthy()
      expect(
        await refusal(tx, sql`update journal_entries set event = 'recorded' where id = ${id}`),
      ).not.toBeNull()
    }))
})
