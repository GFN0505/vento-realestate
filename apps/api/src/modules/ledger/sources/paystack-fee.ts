import { Decimal, paystackFeeSourceLabel, toMoneyString } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { type Books, firstOpenDay, movedWords } from '../books'
import { type DraftLine, line, present } from '../lines'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// Paystack's fee on one transaction (Finance slice 13 plan §2 rule 1, decision 0092): the
// company's part, Paystack's verified `fees` less what the buyer paid towards it when charges are
// passed on (charged − credited). Positive: Dr payment processing fees (6410) / Cr the gateway's
// own 1180 child; negative (the buyer paid more towards the fee than it cost): the other way
// round; zero: nothing (`empty`). Never from a fee table. Posted once per transaction, receipted
// or queued, whatever Vento did with the money: in settleReference's transaction when Verify gave
// the fee, else when the settlement fills it. A transaction whose fee is still unknown is never
// posted (no link, so it posts once the fee is known). Dated the Lagos day it was paid, moved to
// the first open day; on or before the books' start it is inside the gateway's opening balance
// (`covered`). NGN only: money in another currency builds `empty`, as its queue row does.

type Row = {
  received_on: string
  amount: string
  charged_amount: string
  fees: string | null
  currency: string
  gateway_account_id: string
  reference: string
}

async function facts(tx: DbOrTx, organizationId: string, id: string): Promise<Row> {
  const result = await tx.execute<Row>(sql`
    select received_on::text as received_on, amount::text as amount,
      charged_amount::text as charged_amount, fees::text as fees, currency, gateway_account_id,
      reference
    from paystack_transactions
    where organization_id = ${organizationId} and id = ${id}
  `)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: no such Paystack transaction')
  return r
}

/** The company's part of Paystack's fee: fees − (charged − credited). Signed, to the kobo. */
export function companyFeePart(t: { amount: string; charged: string; fees: string }): string {
  const extra = new Decimal(t.charged).minus(t.amount)
  return toMoneyString(new Decimal(t.fees).minus(extra))
}

/** Pure: the fee's two lines, or none when the company's part is zero. */
export function feeLines(t: {
  amount: string
  charged: string
  fees: string
  gatewayAccountId: string
}): DraftLine[] {
  const part = new Decimal(companyFeePart(t))
  if (part.isZero()) return []
  const dims = { collectionAccountId: t.gatewayAccountId }
  const value = part.abs().toFixed(2)
  const [fee, gateway] = part.isPositive()
    ? (['debit', 'credit'] as const)
    : (['credit', 'debit'] as const)
  return present([
    line({ role: 'payment_processing_fees' }, fee, 'NGN', value, null, dims),
    line({ bank: t.gatewayAccountId }, gateway, 'NGN', value, null, dims),
  ])
}

async function build(
  tx: DbOrTx,
  organizationId: string,
  key: LedgerKey,
  books: Books,
): Promise<Built> {
  if (key.event !== 'fee')
    throw new Error(`ledger: a Paystack transaction doesn't post ${key.event}`)
  const r = await facts(tx, organizationId, key.id)
  // Callers post a fee only once it is known (settle.ts, the settlement, the catch-up's filter).
  if (r.fees === null) throw new Error('ledger: a Paystack fee is posted only once it is known')
  if (r.currency !== 'NGN') return { kind: 'empty', event: 'fee' }
  if (books.ledgerStartOn && r.received_on <= books.ledgerStartOn) {
    return { kind: 'covered', event: 'fee' }
  }
  const lines = feeLines({
    amount: r.amount,
    charged: r.charged_amount,
    fees: r.fees,
    gatewayAccountId: r.gateway_account_id,
  })
  if (lines.length === 0) return { kind: 'empty', event: 'fee' }
  const entryDate = firstOpenDay(books, r.received_on)
  const moved = movedWords(books, r.received_on, entryDate)
  const head = paystackFeeSourceLabel(r.reference)
  return {
    kind: 'entry',
    event: 'fee',
    entryDate,
    description: moved ? `${head} · ${moved}` : head,
    ...fresh,
    lines,
  }
}

export const paystackFeeSource: LedgerSourceDef = { table: 'paystack_transactions', build }
