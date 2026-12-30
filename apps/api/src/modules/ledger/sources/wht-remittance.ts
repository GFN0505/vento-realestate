import {
  type NigerianState,
  whtAuthorityLabel,
  whtRemittanceEntryDescription,
  whtRemittanceMemo,
  whtRemittanceReversalEntryDescription,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { assertBalanced, type DraftLine, line, mirror, present } from '../lines'
import { entryLines, readLink } from '../links'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// A WHT remittance (Finance slice 10 plan §5 "The ledger source"; decision 0085; spec *Postings*),
// NGN only, dated its paid-on day:
//   * Dr 2310 WHT payable: NRS, or 2315 WHT payable: state, per vendor, Σ that vendor's items
//     (the liability to the authority discharged, IAS 37.11), memo "WHT December 2026" with
//     "· Ogun" for a state's;
//   * Cr the bank account's own ledger account the amount, memo the authority's reference.
// Per vendor, not per payment: a month of 3,000 payments to 200 vendors is a 201-line entry, and
// each vendor's 2310 balance still nets to nil. amount = Σ items (0115), so it balances exactly,
// with no rounding line. `reversed` (PR 4, decision 0086) mirrors the `paid` entry line for line,
// dated the reversal's day (the Lagos day of its last approval), with its reason and request.

type Head = {
  period_month: string
  authority: 'nrs' | 'state'
  authority_state: NigerianState | null
  paid_on: string
  collection_account_id: string
  reference: string
  amount: string
}

type VendorSum = { vendor_id: string; amount: string }

async function facts(tx: DbOrTx, organizationId: string, id: string) {
  const head = await tx.execute<Head>(sql`
    select period_month::text, authority::text as authority, authority_state, paid_on::text,
      collection_account_id, reference, amount::text
    from wht_remittances where organization_id = ${organizationId} and id = ${id}`)
  const h = head.rows[0]
  if (!h) throw new Error('ledger: no such WHT remittance')
  // Vendors in the order their first covered payment was made, then by id: a stable entry.
  const vendors = await tx.execute<VendorSum>(sql`
    select i.vendor_id, sum(i.amount)::text as amount
    from wht_remittance_items i
    join bill_payments p on p.organization_id = i.organization_id and p.id = i.payment_id
    where i.organization_id = ${organizationId} and i.remittance_id = ${id}
    group by i.vendor_id
    order by min(p.paid_on), i.vendor_id`)
  return { head: h, vendors: vendors.rows }
}

/** Pure: the remittance's lines. */
export function whtRemittanceLines(h: Head, vendors: readonly VendorSum[]): DraftLine[] {
  const role = h.authority === 'state' ? 'wht_payable_state' : 'wht_payable_federal'
  const memo = whtRemittanceMemo(h.period_month, h.authority === 'state' ? h.authority_state : null)
  const bank = line({ bank: h.collection_account_id }, 'credit', 'NGN', h.amount, null, {
    collectionAccountId: h.collection_account_id,
  })
  const lines = present([
    ...vendors.map((v) => {
      const l = line({ role }, 'debit', 'NGN', v.amount, null, { contactId: v.vendor_id })
      return l && { ...l, memo }
    }),
    bank && { ...bank, memo: h.reference },
  ])
  assertBalanced(lines)
  return lines
}

async function reversed(tx: DbOrTx, organizationId: string, id: string): Promise<Built> {
  const result = await tx.execute<{
    reversed_on: string
    reason: string
    approval_request_id: string
    period_month: string
    authority: 'nrs' | 'state'
    authority_state: NigerianState | null
    reference: string
  }>(sql`
    select v.reversed_on::text, v.reason, v.approval_request_id, r.period_month::text,
      r.authority::text as authority, r.authority_state, r.reference
    from wht_remittance_reversals v
    join wht_remittances r on r.organization_id = v.organization_id and r.id = v.remittance_id
    where v.organization_id = ${organizationId} and v.remittance_id = ${id}`)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: the WHT remittance is not reversed')
  const original = await readLink(tx, organizationId, 'wht_remittance', id, ['paid'])
  if (original?.outcome !== 'posted' || !original.entryId) {
    throw new Error('ledger: a WHT remittance reverses only its posted entry')
  }
  return {
    kind: 'entry',
    event: 'reversed',
    entryDate: r.reversed_on,
    description: whtRemittanceReversalEntryDescription(
      r.period_month,
      whtAuthorityLabel(r.authority, r.authority_state),
      r.reference,
    ),
    reversesEntryId: original.entryId,
    reason: r.reason,
    approvalRequestId: r.approval_request_id,
    lines: mirror(await entryLines(tx, organizationId, original.entryId)),
  }
}

async function build(tx: DbOrTx, organizationId: string, key: LedgerKey): Promise<Built> {
  if (key.event === 'reversed') return reversed(tx, organizationId, key.id)
  if (key.event !== 'paid') throw new Error(`ledger: a WHT remittance doesn't post ${key.event}`)
  const { head, vendors } = await facts(tx, organizationId, key.id)
  return {
    kind: 'entry',
    event: 'paid',
    entryDate: head.paid_on,
    description: whtRemittanceEntryDescription(
      head.period_month,
      whtAuthorityLabel(head.authority, head.authority_state),
      head.reference,
    ),
    ...fresh,
    lines: whtRemittanceLines(head, vendors),
  }
}

export const whtRemittanceSource: LedgerSourceDef = { table: 'wht_remittances', build }
