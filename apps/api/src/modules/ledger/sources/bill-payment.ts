import {
  billPaymentEntryDescription,
  billPaymentReversalEntryDescription,
  Decimal,
  type NigerianState,
  type WhtCategory,
  whtMemo,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { assertBalanced, type DraftLine, line, mirror, present } from '../lines'
import { entryLines, readLink } from '../links'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// A bill payment (Finance slice 9 plan §5 "The source"; spec *Postings*), NGN only, dated its
// paid-on day, every payable and WHT line naming the vendor:
//   * Dr 2100 trade payables the amount settled (the obligation discharged: cash and WHT
//     together, IFRS 9.3.3.1);
//   * Cr the bank account's own ledger account what left the bank;
//   * Cr 2310 WHT payable: NRS, or 2315 WHT payable: state, per WHT line with an amount (a
//     liability to the authority until remitted, IAS 37.11), memo "WHT 2% · building
//     construction", "· Ogun" for a state's, "· no TIN, doubled" when the multiplier isn't 1.
// settled = bank + Σ WHT by construction, so it balances exactly with no rounding line.
// `reversed` (PR 3, decision 0084) mirrors the `paid` entry line for line, dated the reversal's
// day (the Lagos day of its approval), with its reason and request.

type Head = {
  number: string
  vendor_id: string
  vendor_name: string
  paid_on: string
  collection_account_id: string
  bank_reference: string | null
  settled: string
  bank_amount: string
}

type WhtRow = {
  category: WhtCategory
  rate: string
  multiplier: string
  amount: string
  authority: 'nrs' | 'state'
  authority_state: NigerianState | null
}

async function facts(tx: DbOrTx, organizationId: string, id: string) {
  const head = await tx.execute<Head>(sql`
    select b.number, p.vendor_id, c.name as vendor_name, p.paid_on::text, p.collection_account_id,
      p.bank_reference, p.settled::text, p.bank_amount::text
    from bill_payments p
    join vendor_bills b on b.organization_id = p.organization_id and b.id = p.bill_id
    join contacts c on c.organization_id = p.organization_id and c.id = p.vendor_id
    where p.organization_id = ${organizationId} and p.id = ${id}`)
  const h = head.rows[0]
  if (!h) throw new Error('ledger: no such bill payment')
  const wht = await tx.execute<WhtRow>(sql`
    select category::text as category, rate::text, multiplier::text, amount::text,
      authority::text as authority, authority_state
    from bill_payment_wht
    where organization_id = ${organizationId} and payment_id = ${id} and amount > 0
    order by position`)
  return { head: h, wht: wht.rows }
}

/** Pure: the payment's lines. */
export function billPaymentLines(h: Head, wht: readonly WhtRow[]): DraftLine[] {
  const vendor = { contactId: h.vendor_id }
  const bank = line({ bank: h.collection_account_id }, 'credit', 'NGN', h.bank_amount, null, {
    collectionAccountId: h.collection_account_id,
  })
  const lines = present([
    line({ role: 'trade_payables' }, 'debit', 'NGN', h.settled, null, vendor),
    bank && h.bank_reference ? { ...bank, memo: h.bank_reference } : bank,
    ...wht.map((w) => {
      const role = w.authority === 'state' ? 'wht_payable_state' : 'wht_payable_federal'
      const l = line({ role }, 'credit', 'NGN', w.amount, null, vendor)
      // The rate actually kept back ("WHT 4% · … · no TIN, doubled").
      const memo = whtMemo({
        rate: new Decimal(w.rate).times(w.multiplier).toFixed(4),
        category: w.category,
        state: w.authority === 'state' ? w.authority_state : null,
        multiplier: w.multiplier,
      })
      return l && { ...l, memo }
    }),
  ])
  assertBalanced(lines)
  return lines
}

async function reversed(tx: DbOrTx, organizationId: string, id: string): Promise<Built> {
  const result = await tx.execute<{
    reversed_on: string
    reason: string
    approval_request_id: string
    number: string
    vendor_name: string
    bank_reference: string | null
  }>(sql`
    select r.reversed_on::text, r.reason, r.approval_request_id, b.number,
      c.name as vendor_name, p.bank_reference
    from bill_payment_reversals r
    join bill_payments p on p.organization_id = r.organization_id and p.id = r.payment_id
    join vendor_bills b on b.organization_id = r.organization_id and b.id = r.bill_id
    join contacts c on c.organization_id = p.organization_id and c.id = p.vendor_id
    where r.organization_id = ${organizationId} and r.payment_id = ${id}`)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: the bill payment is not reversed')
  const original = await readLink(tx, organizationId, 'bill_payment', id, ['paid'])
  if (original?.outcome !== 'posted' || !original.entryId) {
    throw new Error('ledger: a bill payment reverses only its posted entry')
  }
  return {
    kind: 'entry',
    event: 'reversed',
    entryDate: r.reversed_on,
    description: billPaymentReversalEntryDescription(r.number, r.vendor_name, r.bank_reference),
    reversesEntryId: original.entryId,
    reason: r.reason,
    approvalRequestId: r.approval_request_id,
    lines: mirror(await entryLines(tx, organizationId, original.entryId)),
  }
}

async function build(tx: DbOrTx, organizationId: string, key: LedgerKey): Promise<Built> {
  if (key.event === 'reversed') return reversed(tx, organizationId, key.id)
  if (key.event !== 'paid') throw new Error(`ledger: a bill payment doesn't post ${key.event}`)
  const { head, wht } = await facts(tx, organizationId, key.id)
  return {
    kind: 'entry',
    event: 'paid',
    entryDate: head.paid_on,
    description: billPaymentEntryDescription(head.number, head.vendor_name, head.bank_reference),
    ...fresh,
    lines: billPaymentLines(head, wht),
  }
}

export const billPaymentSource: LedgerSourceDef = { table: 'bill_payments', build }
