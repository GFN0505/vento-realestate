import { type PayBillInput, payBillInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { DbOrTx } from '@/db/client'
import { settle } from '@/modules/ledger/ledger.test-world'
import { rulesWorld, sentAndApproved } from './bills.approve.test-world'
import type { BillsWorld } from './bills.test-world'
import { payBill } from './pay'

// Helpers for the bill payment tests (Finance slice 9 PR 1): the bills world with BUA's TIN on
// file and BILL-0001 (2,000 bags, ₦21,070,000.00) approved, a payment's input, its entry, and the
// stored WHT lines.

export const BUA_TIN = '20417765-0001'
export const PAID_ON = '2026-12-20'
export const TOTAL = '21070000.00'
let keys = 0
type PayInput = z.output<typeof payBillInput>

export async function payWorld(tx: DbOrTx, o: { tin?: boolean } = {}) {
  const w = await rulesWorld(tx)
  if (o.tin !== false) {
    await tx.execute(sql`update contacts set tin = ${BUA_TIN}
      where organization_id = ${w.org.id} and id = ${w.bua.id}`)
  }
  const { id } = await sentAndApproved(w, tx)
  return { ...w, billId: id }
}
export type PayWorld = Awaited<ReturnType<typeof payWorld>>

/** A payment of `settle` on the bill from Wema on PAID_ON, at the bill's current version. */
export async function payInput(
  w: BillsWorld,
  billId: string,
  settleAmount: string,
  more: Partial<PayBillInput> = {},
): Promise<PayInput> {
  const row = await w.billRow(billId)
  keys += 1
  return payBillInput.parse({
    billId,
    version: row.version,
    requestKey: `0190a000-0000-7000-8000-${String(keys).padStart(12, '0')}`,
    settle: settleAmount,
    paidOn: PAID_ON,
    collectionAccountId: w.wema,
    ...more,
  })
}

/** Pays through the service (so a test can name `today`), then runs the commit checks. */
export async function payAs(
  tx: DbOrTx,
  w: BillsWorld,
  input: PayInput,
  today = PAID_ON,
  user = w.tunde.user,
) {
  const out = await payBill(await w.ctx(user), input, today)
  await settle(tx)
  return out
}

type EntryLine = {
  code: string
  debit: string
  credit: string
  contact: string | null
  bank: string | null
  memo: string | null
}

/** The payment's `paid` entry, its lines in order. */
export async function paymentEntry(tx: DbOrTx, orgId: string, paymentId: string) {
  const result = await tx.execute<
    EntryLine & { entry_date: string; description: string; entity_id: string }
  >(sql`
    select a.code, l.debit::text, l.credit::text, l.contact_id as contact,
      l.collection_account_id as bank, l.memo, e.entry_date::text, e.description, e.entity_id
    from journal_entries e
    join journal_lines l on l.organization_id = e.organization_id and l.entry_id = e.id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where e.organization_id = ${orgId} and e.source_type = 'bill_payment'
      and e.source_id = ${paymentId} and e.event = 'paid'
    order by l.position`)
  return result.rows
}

/** The payment's stored WHT lines. */
export async function whtRows(tx: DbOrTx, orgId: string, paymentId: string) {
  const result = await tx.execute<{
    category: string
    base: string
    rate: string | null
    multiplier: string
    amount: string
    authority: string | null
    state: string | null
    exemption: string | null
    multiplier_rule: boolean
  }>(sql`
    select category::text, base::text, rate::text, multiplier::text, amount::text,
      authority::text, authority_state as state, exemption::text,
      multiplier_rule_id is not null as multiplier_rule
    from bill_payment_wht where organization_id = ${orgId} and payment_id = ${paymentId}
    order by position`)
  return result.rows
}
