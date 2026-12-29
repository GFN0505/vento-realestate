import {
  accountTail,
  type BillPayment,
  journalRef,
  type NigerianState,
  type WhtCategory,
  type WhtExemption,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { shownLine } from './pay-read'

// A bill's payments as its page shows them (Finance slice 9 plan §4 `billPayment`): oldest
// first, each with its account, entry and WHT lines as stored (the rule, rate and multiplier it
// used, never worked out again). Reversals arrive with PR 3.

type PaymentRow = {
  id: string
  paid_on: string
  bank_name: string
  account_number: string
  bank_reference: string | null
  settled: string
  wht_amount: string
  bank_amount: string
  recorded_by: string
  entry_id: string | null
  entry_number: number | null
}

type WhtRow = {
  payment_id: string
  position: number
  description: string
  category: WhtCategory
  base: string
  rate: string | null
  multiplier: string
  amount: string
  authority: 'nrs' | 'state' | null
  authority_state: NigerianState | null
  exemption: WhtExemption | null
  line_amount: string
}

export async function billPaymentsOf(
  tx: DbOrTx,
  organizationId: string,
  billId: string,
): Promise<BillPayment[]> {
  const payments = await tx.execute<PaymentRow>(sql`
    select p.id, p.paid_on::text, a.bank_name, a.account_number, p.bank_reference,
      p.settled::text, p.wht_amount::text, p.bank_amount::text, u.name as recorded_by,
      j.id as entry_id, j.number as entry_number
    from bill_payments p
    join collection_accounts a on a.organization_id = p.organization_id
      and a.id = p.collection_account_id
    join users u on u.id = p.recorded_by_user_id
    left join posting_links l on l.organization_id = p.organization_id
      and l.source_type = 'bill_payment' and l.source_id = p.id and l.event = 'paid'
      and l.outcome = 'posted'
    left join journal_entries j on j.organization_id = l.organization_id and j.id = l.entry_id
    where p.organization_id = ${organizationId} and p.bill_id = ${billId}
    order by p.paid_on, p.created_at, p.id
    limit 100`)
  if (payments.rows.length === 0) return []
  const wht = await tx.execute<WhtRow>(sql`
    select w.payment_id, w.position, l.description, w.category::text as category,
      w.base::text, w.rate::text, w.multiplier::text, w.amount::text,
      w.authority::text as authority, w.authority_state, w.exemption::text as exemption,
      w.line_amount::text
    from bill_payment_wht w
    join vendor_bill_lines l on l.organization_id = w.organization_id and l.id = w.bill_line_id
    where w.organization_id = ${organizationId} and w.bill_id = ${billId}
    order by w.position`)
  return payments.rows.map((p) => ({
    id: p.id,
    paidOn: p.paid_on,
    account: `${p.bank_name} ${accountTail(p.account_number)}`,
    reference: p.bank_reference,
    settled: p.settled,
    wht: p.wht_amount,
    bank: p.bank_amount,
    recordedBy: p.recorded_by,
    entry:
      p.entry_id && p.entry_number !== null
        ? { id: p.entry_id, number: journalRef(Number(p.entry_number)) }
        : null,
    whtLines: wht.rows
      .filter((w) => w.payment_id === p.id)
      .map((w) =>
        shownLine({
          billLineId: '',
          position: w.position,
          description: w.description,
          category: w.category,
          lineAmount: w.line_amount,
          base: w.base,
          ruleId: null,
          rate: w.rate,
          multiplierRuleId: null,
          multiplier: w.multiplier,
          amount: w.amount,
          authority: w.authority,
          authorityState: w.authority_state,
          exemption: w.exemption,
          missing: false,
        }),
      ),
    reversal: null,
  }))
}
