import { Decimal, type FxRateSource, subscriptionRef, toMoneyString } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  assertCurrencyBalanced,
  balancingLine,
  type DraftLine,
  type LineDims,
  type LineFx,
  line,
  present,
  withRounding,
} from '../lines'
import { countedSplits, type ReceiptSplit } from '../split'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// The refund due (Finance slice 2 plan §2; decisions 0051 and 0058), dated the ending's
// `ended_on`: the sale's money held comes off 2200 and 2210 by the same split its receipts were
// credited with, and goes to refunds payable (2220, what is owed back) and deductions kept (4100).
// NGN plan: one 2200 and one 2210 line. Foreign plan: one 2200 (and 2210) line per counted
// receipt at that receipt's own rate, so each mirrors what was credited; 2220 and 4100 at the
// refund's rate (the sale's, with its source and date); the naira difference is realised FX
// (7100): a debit is a loss, a credit a gain.

export type RefundFacts = {
  id: string
  subscriptionId: string
  subscriptionNo: number
  contactId: string
  projectId: string
  endedOn: string
  currency: string
  kept: string
  due: string
  keptNgn: string
  dueNgn: string
  /** The refund's rate with the sale's source and date; null for NGN. */
  fx: LineFx | null
}

type Row = {
  id: string
  subscription_id: string
  subscription_no: number
  contact_id: string
  project_id: string
  ended_on: string
  currency: string
  kept: string
  due: string
  kept_ngn: string
  due_ngn: string
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
}

async function facts(tx: DbOrTx, organizationId: string, id: string): Promise<RefundFacts> {
  const result = await tx.execute<Row>(sql`
    select f.id, f.subscription_id, s.number as subscription_no, s.contact_id, s.project_id,
      e.ended_on::text as ended_on, f.currency, f.kept, f.due, f.kept_ngn, f.due_ngn, f.fx_rate,
      s.fx_rate_source, s.fx_rate_date::text as fx_rate_date
    from refunds f
    join subscriptions s on s.organization_id = f.organization_id and s.id = f.subscription_id
    join subscription_endings e on e.organization_id = f.organization_id and e.id = f.ending_id
    where f.organization_id = ${organizationId} and f.id = ${id}
  `)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: no such refund')
  const fx =
    r.fx_rate && r.fx_rate_source && r.fx_rate_date
      ? { rate: r.fx_rate, source: r.fx_rate_source, date: r.fx_rate_date }
      : null
  if (r.currency !== 'NGN' && !fx) throw new Error('ledger: a foreign sale has no rate')
  return {
    id: r.id,
    subscriptionId: r.subscription_id,
    subscriptionNo: r.subscription_no,
    contactId: r.contact_id,
    projectId: r.project_id,
    endedOn: r.ended_on,
    currency: r.currency,
    kept: r.kept,
    due: r.due,
    keptNgn: r.kept_ngn,
    dueNgn: r.due_ngn,
    fx,
  }
}

const total = (splits: readonly ReceiptSplit[], part: 'held' | 'charges') =>
  toMoneyString(splits.reduce((t, s) => t.plus(s[part]), new Decimal(0)))

/** Pure: the money held coming off, one pair for NGN, one pair per receipt otherwise. */
function heldDebits(f: RefundFacts, splits: readonly ReceiptSplit[], sale: LineDims) {
  if (f.currency === 'NGN') {
    return [
      line({ role: 'contract_liability' }, 'debit', 'NGN', total(splits, 'held'), null, sale),
      line({ role: 'buyer_charges_held' }, 'debit', 'NGN', total(splits, 'charges'), null, sale),
    ]
  }
  return splits.flatMap((s) => [
    line({ role: 'contract_liability' }, 'debit', s.currency, s.held, s.fx, sale),
    line({ role: 'buyer_charges_held' }, 'debit', s.currency, s.charges, s.fx, sale),
  ])
}

/** Pure: the refund due's lines from the refund and the sale's counted receipts. */
export function refundDueLines(f: RefundFacts, splits: readonly ReceiptSplit[]): DraftLine[] {
  const sale = { projectId: f.projectId, subscriptionId: f.subscriptionId, contactId: f.contactId }
  const lines = present([
    ...heldDebits(f, splits, sale),
    line({ role: 'refunds_payable' }, 'credit', f.currency, f.due, f.fx, sale),
    line({ role: 'deductions_kept' }, 'credit', f.currency, f.kept, f.fx, sale),
  ])
  assertCurrencyBalanced(lines)
  const fx = balancingLine({ role: 'fx_realised' }, lines, sale, 'Exchange difference')
  return withRounding(present([...lines, f.currency === 'NGN' ? null : fx]), sale)
}

async function build(tx: DbOrTx, organizationId: string, key: LedgerKey): Promise<Built> {
  if (key.event !== 'due') throw new Error(`ledger: a refund doesn't post ${key.event}`)
  const f = await facts(tx, organizationId, key.id)
  const splits = await countedSplits(tx, organizationId, f.subscriptionId)
  return {
    kind: 'entry',
    event: 'due',
    entryDate: f.endedOn,
    description: `Refund due on ${subscriptionRef(f.subscriptionNo)}`,
    ...fresh,
    lines: refundDueLines(f, splits),
  }
}

export const refundDueSource: LedgerSourceDef = { table: 'refunds', build }
