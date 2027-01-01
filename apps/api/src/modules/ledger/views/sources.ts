import {
  type BankItemKind,
  bankItemDescription,
  billPaymentSourceLabel,
  billSourceLabel,
  collectionAccountLabel,
  grnSourceLabel,
  type LedgerEvent,
  type LedgerSource,
  MANUAL_JOURNAL_SOURCE_LABEL,
  nigerianState,
  openingBalanceSourceLabel,
  openingPositionSourceLabel,
  paystackFeeSourceLabel,
  paystackSettlementSourceLabel,
  REMOVED_SOURCE_LABEL,
  receiptRef,
  receiptSourceLabel,
  refundDueSourceLabel,
  refundPaidSourceLabel,
  revaluationDescription,
  type SourceRef,
  type SourceTarget,
  subscriptionRef,
  unmatchedSourceLabel,
  whtAuthorityLabel,
  whtRemittanceSourceLabel,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Each entry's source as Journals and the entry show it (Finance slice 4 plan §5 "Sources"): a
// label naming the record by its reference and, when the record is still there, where it opens.
// For a page of entries (or lines), one query per source type present, never one per entry.
// Every read is a left join or a lookup by id within the organization: a register import's Undo
// deletes its sale and opening rows (decision 0066), so a missing row is worded, never an error.

export type SourceKey = {
  entryId: string
  sourceType: LedgerSource
  sourceId: string
  event: LedgerEvent
}

type Found = { label: string; target: SourceTarget | null }
type Reader = (tx: DbOrTx, organizationId: string, ids: SQL) => Promise<Map<string, Row>>
type Row = Record<string, unknown> & { id: string }

const UNDOS: readonly LedgerEvent[] = ['undone', 'undone_covered']

async function rows(tx: DbOrTx, query: SQL): Promise<Map<string, Row>> {
  const result = await tx.execute<Row>(query)
  return new Map(result.rows.map((r) => [r.id, r]))
}

const READERS: Partial<Record<LedgerSource, Reader>> = {
  receipt: (tx, org, ids) =>
    rows(
      tx,
      sql`select id, number from receipts where organization_id = ${org} and id in (${ids})`,
    ),
  refund: (tx, org, ids) =>
    rows(
      tx,
      sql`select f.id, s.id as subscription_id, s.number as sub_no from refunds f
        join subscriptions s on s.organization_id = f.organization_id and s.id = f.subscription_id
        where f.organization_id = ${org} and f.id in (${ids})`,
    ),
  refund_payment: (tx, org, ids) =>
    rows(
      tx,
      sql`select p.id, s.id as subscription_id, s.number as sub_no from refund_payments p
        join subscriptions s on s.organization_id = p.organization_id and s.id = p.subscription_id
        where p.organization_id = ${org} and p.id in (${ids})`,
    ),
  grn: (tx, org, ids) =>
    rows(
      tx,
      sql`select id, reference, purchase_order_id from goods_receipts
        where organization_id = ${org} and id in (${ids})`,
    ),
  opening_position: (tx, org, ids) =>
    rows(
      tx,
      sql`select r.id, s.id as subscription_id, s.number as sub_no from receipts r
        join subscriptions s on s.organization_id = r.organization_id and s.id = r.subscription_id
        where r.organization_id = ${org} and r.id in (${ids}) and r.kind = 'opening'`,
    ),
  opening_balance: (tx, org, ids) =>
    rows(
      tx,
      sql`select id, round, entity_id from opening_balances
        where organization_id = ${org} and id in (${ids})`,
    ),
  // Finance slice 7: revaluation runs (append-only, so always there once posted).
  fx_revaluation: (tx, org, ids) => revaluationRows(tx, org, ids),
  opening_revaluation: (tx, org, ids) => revaluationRows(tx, org, ids),
  // Finance slice 8: bills are never deleted (void keeps the number), so always there once posted.
  vendor_bill: (tx, org, ids) =>
    rows(
      tx,
      sql`select id, number from vendor_bills where organization_id = ${org} and id in (${ids})`,
    ),
  // Finance slice 9: payments are append-only, so always there once posted.
  bill_payment: (tx, org, ids) =>
    rows(
      tx,
      sql`select p.id, b.id as bill_id, b.number from bill_payments p
        join vendor_bills b on b.organization_id = p.organization_id and b.id = p.bill_id
        where p.organization_id = ${org} and p.id in (${ids})`,
    ),
  // Finance slice 10: remittances are append-only, so always there once posted.
  wht_remittance: (tx, org, ids) =>
    rows(
      tx,
      sql`select id, period_month::text as period_month, authority::text as authority,
          authority_state from wht_remittances where organization_id = ${org} and id in (${ids})`,
    ),
  // Finance slice 12: queue rows are never deleted, so always there once posted.
  unmatched_money: (tx, org, ids) =>
    rows(
      tx,
      sql`select u.id, t.reference from unmatched_money u
        join paystack_transactions t on t.organization_id = u.organization_id
          and t.id = u.paystack_transaction_id
        where u.organization_id = ${org} and u.id in (${ids})`,
    ),
  // Finance slice 13: transactions and settlements are kept for good once posted.
  paystack_transaction: (tx, org, ids) =>
    rows(
      tx,
      sql`select id, reference from paystack_transactions
        where organization_id = ${org} and id in (${ids})`,
    ),
  paystack_settlement: (tx, org, ids) =>
    rows(
      tx,
      sql`select id, settled_on::text as settled_on, entity_id from paystack_settlements
        where organization_id = ${org} and id in (${ids})`,
    ),
  // Finance slice 14: a bank item's line is final once matched, so always there once posted.
  bank_item: (tx, org, ids) =>
    rows(
      tx,
      sql`select l.id, l.line_on::text as line_on, l.bank_item_kind::text as kind, a.bank_name,
          a.account_name, a.account_number
        from bank_statement_lines l
        join collection_accounts a on a.organization_id = l.organization_id
          and a.id = l.collection_account_id
        where l.organization_id = ${org} and l.id in (${ids})`,
    ),
}

function revaluationRows(tx: DbOrTx, org: string, ids: SQL) {
  return rows(
    tx,
    sql`select id, kind::text as kind, revalued_on::text as revalued_on from fx_revaluations
      where organization_id = ${org} and id in (${ids})`,
  )
}

const sub = (r: Row): SourceTarget => ({
  kind: 'subscription',
  subscriptionId: String(r.subscription_id),
})

/** The label and link of one entry's source, from its row (undefined = gone). */
export function describeSource(key: SourceKey, r: Row | undefined): Found {
  const removed = { label: REMOVED_SOURCE_LABEL, target: null }
  switch (key.sourceType) {
    case 'receipt':
      if (!r) return removed
      return {
        label: receiptSourceLabel(receiptRef(Number(r.number))),
        target: { kind: 'receipt', receiptId: r.id },
      }
    case 'refund':
      return r
        ? { label: refundDueSourceLabel(subscriptionRef(Number(r.sub_no))), target: sub(r) }
        : removed
    case 'refund_payment':
      return r
        ? { label: refundPaidSourceLabel(subscriptionRef(Number(r.sub_no))), target: sub(r) }
        : removed
    case 'grn':
      if (!r) return removed
      return {
        label: grnSourceLabel(String(r.reference)),
        target: {
          kind: 'purchase_order',
          purchaseOrderId: String(r.purchase_order_id),
          goodsReceiptId: r.id,
        },
      }
    case 'opening_position':
      return {
        label: openingPositionSourceLabel(
          r ? subscriptionRef(Number(r.sub_no)) : null,
          UNDOS.includes(key.event),
        ),
        target: r ? sub(r) : null,
      }
    case 'opening_balance':
      if (!r) return removed
      return {
        label: openingBalanceSourceLabel(Number(r.round)),
        target: { kind: 'opening_balances', entityId: String(r.entity_id) },
      }
    case 'manual_journal':
      return { label: MANUAL_JOURNAL_SOURCE_LABEL, target: null }
    case 'fx_revaluation':
    case 'opening_revaluation':
      if (!r) return removed
      return {
        label: revaluationDescription(
          key.sourceType === 'opening_revaluation' ? 'start' : 'month_end',
          String(r.revalued_on),
        ),
        target: null,
      }
    case 'vendor_bill':
      // "Bill BILL-0001" for the entry and its void's mirror; both open the bill.
      return r
        ? {
            label: billSourceLabel(String(r.number)),
            target: { kind: 'vendor_bill', billId: r.id },
          }
        : removed
    case 'bill_payment':
      // "Payment on BILL-0001": opens the bill it paid.
      return r
        ? {
            label: billPaymentSourceLabel(String(r.number)),
            target: { kind: 'vendor_bill', billId: String(r.bill_id) },
          }
        : removed
    case 'wht_remittance': {
      // "WHT remittance · December 2026 · NRS". The Taxes page (PR 5) has no link kind yet.
      if (!r) return removed
      const authority = r.authority === 'state' ? 'state' : 'nrs'
      const state = nigerianState.safeParse(r.authority_state).data ?? null
      return {
        label: whtRemittanceSourceLabel(
          String(r.period_month),
          whtAuthorityLabel(authority, state),
        ),
        target: null,
      }
    }
    case 'unmatched_money':
      // "Unmatched money in · ref T7c1…": the queue has no link kind until its web lands.
      return { label: unmatchedSourceLabel(r ? String(r.reference) : null), target: null }
    case 'paystack_transaction':
      // "Paystack fee · ref T7c1…": the transaction has no page of its own.
      return { label: paystackFeeSourceLabel(r ? String(r.reference) : null), target: null }
    case 'paystack_settlement':
      // "Paystack settlement · 2 Jan 2027": the Settlements panel has no link kind yet (PR 3).
      return { label: paystackSettlementSourceLabel(r ? String(r.settled_on) : null), target: null }
    case 'bank_item': {
      // "Bank charges · Wema Bank ··6789 · 28 Dec 2026": statements have no link kind yet (PR 3).
      if (!r) return removed
      const account = collectionAccountLabel({
        kind: 'bank',
        bankName: String(r.bank_name),
        accountName: String(r.account_name),
        accountNumber: r.account_number === null ? null : String(r.account_number),
      })
      const label = bankItemDescription(r.kind as BankItemKind, account, String(r.line_on))
      return { label, target: null }
    }
  }
}

/** Each entry's source, by entry id: one query per source type in `keys`. */
export async function sourceRefs(
  tx: DbOrTx,
  organizationId: string,
  keys: readonly SourceKey[],
): Promise<Map<string, SourceRef>> {
  const byType = new Map<LedgerSource, Set<string>>()
  for (const k of keys) {
    const set = byType.get(k.sourceType) ?? new Set<string>()
    set.add(k.sourceId)
    byType.set(k.sourceType, set)
  }
  const found = new Map<LedgerSource, Map<string, Row>>()
  // One after another: a transaction is one connection, so they would queue anyway.
  for (const [type, ids] of byType) {
    const read = READERS[type]
    if (!read) continue
    const list = sql.join(
      [...ids].map((v) => sql`${v}::uuid`),
      sql`, `,
    )
    found.set(type, await read(tx, organizationId, list))
  }
  return new Map(
    keys.map((k) => {
      const { label, target } = describeSource(k, found.get(k.sourceType)?.get(k.sourceId))
      return [k.entryId, { type: k.sourceType, event: k.event, label, target }]
    }),
  )
}
