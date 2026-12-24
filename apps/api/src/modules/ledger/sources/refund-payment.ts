import { type FxRateSource, subscriptionRef } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  assertCurrencyBalanced,
  balancingLine,
  type DraftLine,
  type LineFx,
  line,
  present,
  withRounding,
} from '../lines'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// A refund payment (Finance slice 2 plan §2), dated `paid_on`: Dr refunds payable (2220) [sale]
// at the refund's rate, Cr the bank account's own ledger account at the payment's own naira; the
// difference is realised FX (7100). Part payments can leave a kobo of naira on 2220 with no
// currency left; slice 7's revaluation clears it.

export type RefundPaymentFacts = {
  id: string
  subscriptionId: string
  subscriptionNo: number
  contactId: string
  projectId: string
  paidOn: string
  currency: string
  amount: string
  collectionAccountId: string
  /** This payment's own rate, source and date. */
  fx: LineFx | null
  /** The refund's rate, with the sale's source and date. */
  refundFx: LineFx | null
}

type Row = {
  id: string
  subscription_id: string
  subscription_no: number
  contact_id: string
  project_id: string
  paid_on: string
  currency: string
  amount: string
  collection_account_id: string
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
  refund_rate: string | null
  sale_source: FxRateSource | null
  sale_date: string | null
}

const fxOf = (rate: string | null, source: FxRateSource | null, date: string | null) =>
  rate && source && date ? { rate, source, date } : null

async function facts(tx: DbOrTx, organizationId: string, id: string): Promise<RefundPaymentFacts> {
  const result = await tx.execute<Row>(sql`
    select p.id, p.subscription_id, s.number as subscription_no, s.contact_id, s.project_id,
      p.paid_on::text as paid_on, p.currency, p.amount, p.collection_account_id, p.fx_rate,
      p.fx_rate_source, p.fx_rate_date::text as fx_rate_date, f.fx_rate as refund_rate,
      s.fx_rate_source as sale_source, s.fx_rate_date::text as sale_date
    from refund_payments p
    join refunds f on f.organization_id = p.organization_id and f.id = p.refund_id
    join subscriptions s on s.organization_id = p.organization_id and s.id = p.subscription_id
    where p.organization_id = ${organizationId} and p.id = ${id}
  `)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: no such refund payment')
  return {
    id: r.id,
    subscriptionId: r.subscription_id,
    subscriptionNo: r.subscription_no,
    contactId: r.contact_id,
    projectId: r.project_id,
    paidOn: r.paid_on,
    currency: r.currency,
    amount: r.amount,
    collectionAccountId: r.collection_account_id,
    fx: fxOf(r.fx_rate, r.fx_rate_source, r.fx_rate_date),
    refundFx: fxOf(r.refund_rate, r.sale_source, r.sale_date),
  }
}

/** Pure: the payment's lines. */
export function refundPaymentLines(p: RefundPaymentFacts): DraftLine[] {
  const sale = { projectId: p.projectId, subscriptionId: p.subscriptionId, contactId: p.contactId }
  const lines = present([
    line({ role: 'refunds_payable' }, 'debit', p.currency, p.amount, p.refundFx, sale),
    line({ bank: p.collectionAccountId }, 'credit', p.currency, p.amount, p.fx, {
      projectId: p.projectId,
      collectionAccountId: p.collectionAccountId,
    }),
  ])
  assertCurrencyBalanced(lines)
  const fx = balancingLine({ role: 'fx_realised' }, lines, sale, 'Exchange difference')
  return withRounding(present([...lines, p.currency === 'NGN' ? null : fx]), sale)
}

async function build(tx: DbOrTx, organizationId: string, key: LedgerKey): Promise<Built> {
  if (key.event !== 'paid') throw new Error(`ledger: a refund payment doesn't post ${key.event}`)
  const p = await facts(tx, organizationId, key.id)
  return {
    kind: 'entry',
    event: 'paid',
    entryDate: p.paidOn,
    description: `Refund paid on ${subscriptionRef(p.subscriptionNo)}`,
    ...fresh,
    lines: refundPaymentLines(p),
  }
}

export const refundPaymentSource: LedgerSourceDef = { table: 'refund_payments', build }
