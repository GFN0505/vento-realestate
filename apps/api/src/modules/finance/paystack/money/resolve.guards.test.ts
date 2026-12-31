import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { pgErrorCode } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { resolveWorld } from './resolve.test-world'

// 0130–0131's guards on matching (Finance slice 13 plan §3, §9 "Database guards"), by raw SQL as a
// forgotten path or a hand-written statement would try it. The services check first; these are
// the backstop.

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

/** A matched row (and its receipt) and an open one, in Victoria. */
async function matched(tx: DbOrTx) {
  const w = await resolveWorld(tx)
  const done = await w.queueUnknown('1000.00')
  const out = await w.match(w.tunde.user, done.id, w.adaezeSale)
  const open = await w.queueUnknown('2000.00')
  return { w, done, open, receiptId: out.receipt.id }
}

/** A copy of `receiptId` with its number moved on, and these columns set. */
const copyOf = (receiptId: string, set: SQL) => sql`
  insert into receipts (organization_id, entity_id, subscription_id, contact_id, kind, number,
    received_on, amount, currency, amount_ngn, method, collection_account_id, status,
    recorded_by_user_id, paystack_transaction_id, unmatched_money_id, snapshot)
  select organization_id, entity_id, subscription_id, contact_id, kind, number + 100000,
    received_on, amount, currency, amount_ngn, method, collection_account_id, status,
    recorded_by_user_id, paystack_transaction_id, unmatched_money_id, snapshot
  from (select r.*, ${set} from receipts r where r.id = ${receiptId}) r`

describe('matching guards', T, () => {
  it('refuse a second receipt on a matched row, and one on another row’s payment', () =>
    withRollback(async (tx) => {
      const { receiptId, open } = await matched(tx)
      expect(await refusal(tx, copyOf(receiptId, sql`1 as x`))).toMatchObject({
        constraint: 'receipts_one_match',
      })
      // The open row's id with the matched receipt's payment: the composite key refuses it.
      const wrong = await refusal(
        tx,
        sql`insert into receipts (organization_id, entity_id, subscription_id, contact_id, kind,
            number, received_on, amount, currency, amount_ngn, method, collection_account_id,
            status, recorded_by_user_id, paystack_transaction_id, unmatched_money_id, snapshot)
          select organization_id, entity_id, subscription_id, contact_id, kind, number + 100000,
            received_on, amount, currency, amount_ngn, method, collection_account_id, status,
            recorded_by_user_id, paystack_transaction_id, ${open.id}::uuid, snapshot
          from receipts where id = ${receiptId}`,
      )
      expect(wrong?.code).toBe('23503')
    }))

  it('never move a receipt’s row or payment', () =>
    withRollback(async (tx) => {
      const { receiptId, open } = await matched(tx)
      expect(
        await refusal(
          tx,
          sql`update receipts set unmatched_money_id = ${open.id} where id = ${receiptId}`,
        ),
      ).toMatchObject({ constraint: 'receipts_match_kept' })
      expect(
        await refusal(
          tx,
          sql`update receipts set unmatched_money_id = null where id = ${receiptId}`,
        ),
      ).toMatchObject({ constraint: 'receipts_match_kept' })
    }))

  it('move a row only open → resolved | dismissed, and back only by a reversal', () =>
    withRollback(async (tx) => {
      const { done, open, w } = await matched(tx)
      expect(
        await refusal(
          tx,
          sql`update unmatched_money set status = 'open', resolved_receipt_id = null,
            resolved_by_user_id = null, resolved_at = null where id = ${done.id}`,
        ),
      ).toMatchObject({ constraint: 'unmatched_money_kept', detail: 'reopen' })
      expect(
        await refusal(
          tx,
          sql`update unmatched_money set status = 'dismissed', closed_note = 'Refunded',
            closed_by_user_id = ${w.tunde.user.id}, closed_at = now() where id = ${done.id}`,
        ),
      ).toMatchObject({ constraint: 'unmatched_money_kept', detail: 'status' })
      // Resolved without its receipt: the row's own check.
      expect(
        await refusal(
          tx,
          sql`update unmatched_money set status = 'resolved' where id = ${open.id}`,
        ),
      ).toMatchObject({ code: '23514' })
      expect(
        await refusal(
          tx,
          sql`update unmatched_money set resolved_by_user_id = ${w.aisha.user.id}
            where id = ${done.id}`,
        ),
      ).toMatchObject({ constraint: 'unmatched_money_kept', detail: 'status' })
      expect(
        await refusal(
          tx,
          sql`update unmatched_money set left_note = 'Later on', left_by_user_id =
            ${w.tunde.user.id}, left_at = now() where id = ${done.id}`,
        ),
      ).toMatchObject({ constraint: 'unmatched_money_kept', detail: 'left' })
      expect(
        await refusal(tx, sql`update unmatched_money set amount = 1 where id = ${open.id}`),
      ).toMatchObject({ constraint: 'unmatched_money_kept', detail: 'update' })
      expect(
        await refusal(tx, sql`delete from unmatched_money where id = ${open.id}`),
      ).toMatchObject({ constraint: 'unmatched_money_kept', detail: 'delete' })
    }))

  it('are born open, and a reversed receipt’s row needs its reversal', () =>
    withRollback(async (tx) => {
      const { receiptId, w } = await matched(tx)
      const paid = await w.receipted('3000.00')
      const [plain] = paid.receiptIds
      expect(
        await refusal(
          tx,
          sql`insert into unmatched_money (organization_id, entity_id, paystack_transaction_id,
              transaction_outcome, reversed_receipt_id, amount, currency, received_on, reason)
            select organization_id, entity_id, paystack_transaction_id, 'receipted', id, amount,
              currency, received_on, 'receipt_reversed'
            from receipts where id = ${plain ?? receiptId}`,
        ),
      ).toMatchObject({ constraint: 'unmatched_money_born' })
      expect(
        await refusal(
          tx,
          sql`insert into unmatched_money (organization_id, entity_id, paystack_transaction_id,
              amount, currency, received_on, reason, status, resolved_receipt_id,
              resolved_by_user_id, resolved_at)
            select organization_id, entity_id, paystack_transaction_id, amount, currency,
              received_on, 'unknown_account', 'resolved', id, recorded_by_user_id, now()
            from receipts where id = ${receiptId}`,
        ),
      ).not.toBeNull()
    }))

  it('keep a gateway receipt on a receipted payment or a matched row only', () =>
    withRollback(async (tx) => {
      const { receiptId } = await matched(tx)
      expect(
        await refusal(
          tx,
          sql`insert into receipts (organization_id, entity_id, subscription_id, contact_id, kind,
              number, received_on, amount, currency, amount_ngn, method, collection_account_id,
              status, recorded_by_user_id, paystack_transaction_id, snapshot)
            select organization_id, entity_id, subscription_id, contact_id, kind, number + 100000,
              received_on, amount, currency, amount_ngn, method, collection_account_id, status,
              recorded_by_user_id, paystack_transaction_id, snapshot
            from receipts where id = ${receiptId}`,
        ),
      ).toMatchObject({ constraint: 'receipts_into_gateway' })
    }))
})
