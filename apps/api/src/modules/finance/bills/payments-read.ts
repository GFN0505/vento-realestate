import {
  type BillPayment,
  journalRef,
  type NigerianState,
  type WhtCategory,
  type WhtExemption,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { type RawAccount, rawAccountLabel } from '@/lib/collection-accounts'
import { PAYMENT_REVERSE_ACTION, PAYMENT_TARGET } from './approvals-keys'
import { shownLine } from './pay-read'

// A bill's payments as its page shows them (Finance slice 9 plan §4 `billPayment`): oldest
// first, each with its account, entry and WHT lines as stored (the rule, rate and multiplier it
// used, never worked out again), and its reversal (decision 0084): reversed, with who approved it,
// its day and mirror entry; or waiting, with who asked and the request.

type PaymentRow = RawAccount & {
  id: string
  paid_on: string
  bank_reference: string | null
  settled: string
  wht_amount: string
  bank_amount: string
  recorded_by: string
  entry_id: string | null
  entry_number: number | null
  rv_reason: string | null
  rv_by: string | null
  rv_on: string | null
  rv_request_id: string | null
  rv_entry_id: string | null
  rv_entry_number: number | null
  ask_id: string | null
  ask_reason: string | null
  ask_by: string | null
  end_how: string | null
  end_reason: string | null
  end_by: string | null
  end_comment: string | null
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

/** The bill's first 100 payments; with `only`, just that one (a reversal names any payment). */
export async function billPaymentsOf(
  tx: DbOrTx,
  organizationId: string,
  billId: string,
  only?: string,
): Promise<BillPayment[]> {
  const one = only ? sql`and p.id = ${only}` : sql``
  const oneWht = only ? sql`and w.payment_id = ${only}` : sql``
  const payments = await tx.execute<PaymentRow>(sql`
    select p.id, p.paid_on::text, a.kind::text as kind, a.bank_name, a.account_name,
      a.account_number, p.bank_reference,
      p.settled::text, p.wht_amount::text, p.bank_amount::text, u.name as recorded_by,
      j.id as entry_id, j.number as entry_number,
      rv.reason as rv_reason, ru.name as rv_by, rv.reversed_on::text as rv_on,
      rv.approval_request_id as rv_request_id, rj.id as rv_entry_id, rj.number as rv_entry_number,
      q.id as ask_id, q.reason as ask_reason, q.maker_name as ask_by,
      en.how as end_how, en.ended_reason as end_reason, en.by as end_by, en.comment as end_comment
    from bill_payments p
    join collection_accounts a on a.organization_id = p.organization_id
      and a.id = p.collection_account_id
    join users u on u.id = p.recorded_by_user_id
    left join posting_links l on l.organization_id = p.organization_id
      and l.source_type = 'bill_payment' and l.source_id = p.id and l.event = 'paid'
      and l.outcome = 'posted'
    left join journal_entries j on j.organization_id = l.organization_id and j.id = l.entry_id
    left join bill_payment_reversals rv on rv.organization_id = p.organization_id
      and rv.payment_id = p.id
    left join users ru on ru.id = rv.reversed_by_user_id
    left join posting_links rl on rl.organization_id = p.organization_id
      and rl.source_type = 'bill_payment' and rl.source_id = p.id and rl.event = 'reversed'
      and rl.outcome = 'posted'
    left join journal_entries rj on rj.organization_id = rl.organization_id
      and rj.id = rl.entry_id
    left join approval_requests q on q.organization_id = p.organization_id
      and q.action_key = ${PAYMENT_REVERSE_ACTION} and q.subject_type = ${PAYMENT_TARGET}
      and q.subject_id = p.id and q.status = 'pending'
    -- The last request that ended unapproved, from the bill's audit trail (indexed by target).
    left join lateral (
      select e.metadata->>'ended' as how, e.metadata->>'endedReason' as ended_reason,
        e.actor_name as by, e.metadata->>'comment' as comment
      from audit_events e
      where e.organization_id = p.organization_id and e.target_type = 'vendor_bill'
        and e.target_id = p.bill_id and e.action = 'finance.bill_payment.reversal_ended'
        and e.metadata->>'paymentId' = p.id::text
      order by e.created_at desc, e.id desc
      limit 1
    ) en on true
    where p.organization_id = ${organizationId} and p.bill_id = ${billId} ${one}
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
    where w.organization_id = ${organizationId} and w.bill_id = ${billId} ${oneWht}
    order by w.position`)
  return payments.rows.map((p) => ({
    id: p.id,
    paidOn: p.paid_on,
    account: rawAccountLabel(p),
    reference: p.bank_reference,
    settled: p.settled,
    wht: p.wht_amount,
    bank: p.bank_amount,
    recordedBy: p.recorded_by,
    entry: ref(p.entry_id, p.entry_number),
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
    reversal: reversalOf(p),
    reversalEnded: reversalOf(p) ? null : endedOf(p),
  }))
}

const ref = (id: string | null, n: number | null) =>
  id && n !== null ? { id, number: journalRef(Number(n)) } : null

function reversalOf(p: PaymentRow): BillPayment['reversal'] {
  if (p.rv_reason && p.rv_on) {
    return {
      state: 'reversed',
      reason: p.rv_reason,
      by: p.rv_by ?? 'Someone',
      on: p.rv_on,
      entry: ref(p.rv_entry_id, p.rv_entry_number),
      requestId: p.rv_request_id,
    }
  }
  if (!p.ask_id) return null
  return {
    state: 'waiting',
    reason: p.ask_reason ?? '',
    by: p.ask_by ?? 'Someone',
    on: null,
    entry: null,
    requestId: p.ask_id,
  }
}

/** How the last unapproved request ended; a cancelled one by its asker (or as they left) is silent. */
function endedOf(p: PaymentRow): BillPayment['reversalEnded'] {
  // Out of date: the bill moved since the ask (the request expired as stale).
  const how =
    p.end_how === 'rejected'
      ? 'rejected'
      : p.end_how === 'expired'
        ? p.end_reason === 'stale'
          ? 'out_of_date'
          : 'expired'
        : null
  if (!how) return null
  return { how, by: p.end_by ?? 'Someone', comment: p.end_comment ?? null }
}
