import { Decimal, paystackSettlementSourceLabel } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { type Books, firstOpenDay, movedWords } from '../books'
import { type DraftLine, line, present } from '../lines'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// One Paystack settlement (Finance slice 13 plan §2 rule 4, decision 0092): what Paystack paid
// (its `effective_amount`), Dr the settlement bank's own 1100 child / Cr the gateway's 1180
// child, once, whatever the check said. Never plugged: no line ever posts the difference from the
// settlement's transactions, which stays on clearing for the card and the close checklist. Dated
// the settlement's Lagos day, moved to the first open day; on or before the books' start it is
// inside the opening balances (`covered`). Money in another currency (`not_naira`) builds
// `empty`: the gateway is naira and Paystack shows no rate (§13 Q5), so nothing is converted.

type Row = {
  settled_on: string
  effective_amount: string
  currency: string
  bank_account_id: string
  gateway_account_id: string
}

async function facts(tx: DbOrTx, organizationId: string, id: string): Promise<Row> {
  const result = await tx.execute<Row>(sql`
    select settled_on::text as settled_on, effective_amount::text as effective_amount, currency,
      bank_account_id, gateway_account_id
    from paystack_settlements
    where organization_id = ${organizationId} and id = ${id}
  `)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: no such Paystack settlement')
  return r
}

/** Pure: Dr the bank [its account] / Cr the gateway [its account], what Paystack paid. */
export function settledLines(r: {
  paid: string
  bankAccountId: string
  gatewayAccountId: string
}): DraftLine[] {
  return present([
    line({ bank: r.bankAccountId }, 'debit', 'NGN', r.paid, null, {
      collectionAccountId: r.bankAccountId,
    }),
    line({ bank: r.gatewayAccountId }, 'credit', 'NGN', r.paid, null, {
      collectionAccountId: r.gatewayAccountId,
    }),
  ])
}

async function build(
  tx: DbOrTx,
  organizationId: string,
  key: LedgerKey,
  books: Books,
): Promise<Built> {
  if (key.event !== 'settled') {
    throw new Error(`ledger: a Paystack settlement doesn't post ${key.event}`)
  }
  const r = await facts(tx, organizationId, key.id)
  if (r.currency !== 'NGN' || new Decimal(r.effective_amount).lte(0)) {
    return { kind: 'empty', event: 'settled' }
  }
  if (books.ledgerStartOn && r.settled_on <= books.ledgerStartOn) {
    return { kind: 'covered', event: 'settled' }
  }
  const entryDate = firstOpenDay(books, r.settled_on)
  const moved = movedWords(books, r.settled_on, entryDate)
  const head = paystackSettlementSourceLabel(r.settled_on)
  return {
    kind: 'entry',
    event: 'settled',
    entryDate,
    description: moved ? `${head} · ${moved}` : head,
    ...fresh,
    lines: settledLines({
      paid: r.effective_amount,
      bankAccountId: r.bank_account_id,
      gatewayAccountId: r.gateway_account_id,
    }),
  }
}

export const paystackSettlementSource: LedgerSourceDef = { table: 'paystack_settlements', build }
