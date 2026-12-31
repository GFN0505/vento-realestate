import type { ReversalReason } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { EmailMessage } from '@/email/mailer'
import type { VerifiedTransaction } from '@/integrations/paystack/gateway'
import { LEDGER_CHECKS } from '@/modules/ledger/close/checklist/checks'
import { PAYSTACK_CLEARING_CHECK } from '@/modules/ledger/close/checklist/paystack'
import { UNMATCHED_OPEN_CHECK } from '@/modules/ledger/close/checklist/unmatched'
import { TODAY } from '@/modules/sales/sales.test-world'
import type { TestUser } from '@/test/factories'
import { moneyWorld } from './money.test-world'
import { settleReference } from './settle'

// Finance slice 13 PR 2's world (plan §9 "Resolve"): slice 12's money world (Victoria Gardens
// connected to Paystack, its books started a month ago, Adaeze with her own account and an
// offered sale on A-02, Tunde Ola and Aisha Bello in Finance, the default rules), plus a transfer
// into an account that isn't a buyer's (queued `unknown_account`), Chidi's own sale on A-03, the
// match panel's two calls, the approved reversal and the three close checks. Paystack's Verify is
// scripted per payment; no test reaches Paystack.

/** An account at Paystack that is no buyer's. */
export const STRANGER = { customerCode: 'CUS_nobody', accountNumber: '9900000001' }

export type RowState = {
  status: string
  reason: string
  amount: string
  resolved_receipt_id: string | null
  resolved_by_user_id: string | null
  left_note: string | null
  closed_note: string | null
  reversed_receipt_id: string | null
  transaction_outcome: string
}

export async function resolveWorld(tx: DbOrTx, o: Parameters<typeof moneyWorld>[1] = {}) {
  const w = await moneyWorld(tx, o)
  const chidiSale = await w.sell('A-03', w.chidi.id)
  /** Settles `v` (Verify answers it); what settleReference made. */
  const settle = (v: VerifiedTransaction) =>
    settleReference(w.deps(w.answer(v)), { ...w.lineage, reference: v.reference })
  /** A transfer of `naira` into a stranger's account: one open `unknown_account` row. */
  const queueUnknown = async (naira: string, v: Partial<VerifiedTransaction> = {}) => {
    const t = w.transfer(naira, { to: STRANGER, senderName: 'ADAEZE OKONKWO', ...v })
    const out = await settle(t)
    if (out.kind !== 'queued') throw new Error(`expected queued, got ${out.kind}`)
    return { id: out.unmatchedId, transactionId: out.transactionId, reference: t.reference }
  }
  /** A transfer of `naira` into Adaeze's own account: Paystack's receipt(s). */
  const receipted = async (naira: string, v: Partial<VerifiedTransaction> = {}) => {
    const t = w.transfer(naira, v)
    const out = await settle(t)
    if (out.kind !== 'receipted') throw new Error(`expected receipted, got ${out.kind}`)
    return { receiptIds: out.receiptIds, transactionId: out.transactionId, reference: t.reference }
  }
  const paystack = (user: TestUser) => w.client(user).client.paystack
  const preview = (user: TestUser, id: string, subscriptionId: string) =>
    paystack(user).matchPreview({ id, subscriptionId })
  /** Every email the match panel sent (each call has a mailer of its own). */
  const sent: EmailMessage[] = []
  /** The match panel: preview, then Match and issue receipt with its digest. */
  const match = async (user: TestUser, id: string, subscriptionId: string) => {
    const p = await preview(user, id, subscriptionId)
    const c = w.client(user)
    const out = await c.client.paystack.resolveUnmatched({
      id,
      subscriptionId,
      expectedAllocation: p.digest,
    })
    sent.push(...c.mailer.messages)
    return out
  }
  /** Tunde asks for the reversal and Aisha approves it (the default rule: Finance). */
  const reverse = async (
    receiptId: string,
    o2: { asker?: TestUser; approver?: TestUser; reason?: ReversalReason } = {},
  ) => {
    const out = await w.client(o2.asker ?? w.tunde.user).client.finance.receipts.reverse({
      id: receiptId,
      reason: o2.reason ?? 'wrong_subscription',
      note: 'Paid for the wrong buyer',
    })
    if (out.status !== 'pending') return out
    await w.client(o2.approver ?? w.aisha.user).client.approvals.decide({
      requestId: out.requestId,
      decision: 'approve',
    })
    return out
  }
  const row = async (id: string): Promise<RowState> => {
    const r = await tx.execute<RowState>(sql`select status::text as status, reason::text as reason,
        amount::text as amount, resolved_receipt_id, resolved_by_user_id, left_note, closed_note,
        reversed_receipt_id, transaction_outcome::text as transaction_outcome
      from unmatched_money where organization_id = ${w.org.id} and id = ${id}`)
    const found = r.rows[0]
    if (!found) throw new Error('no such row')
    return found
  }
  /** The company's balance on an account (debit less credit), by code ("2290", "1180-01"). */
  const balance = async (code: string) => {
    const r = await tx.execute<{ b: string }>(sql`
      select coalesce(sum(l.debit - l.credit), 0)::numeric(14, 2)::text as b
      from journal_lines l
      join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
      where l.organization_id = ${w.org.id} and l.entity_id = ${w.victoria.id}
        and a.code = ${code}`)
    return r.rows[0]?.b ?? '0'
  }
  const gatewayCode = async () => {
    const r = await tx.execute<{ code: string }>(sql`select code from ledger_accounts
      where organization_id = ${w.org.id} and collection_account_id = ${w.live.gateway_account_id}`)
    const code = r.rows[0]?.code
    if (!code) throw new Error('the gateway has no ledger account')
    return code
  }
  const scope = (through = TODAY) => ({
    organizationId: w.org.id,
    entityId: w.victoria.id,
    companyName: 'Victoria Gardens Dev. Ltd',
    span: { from: w.startOn, through, label: 'This month' },
    startOn: w.startOn,
    viewer: w.ctx.tunde.member,
  })
  const checks = async (through = TODAY) => ({
    unmatched: await UNMATCHED_OPEN_CHECK.run(tx, scope(through)),
    suspense: await LEDGER_CHECKS.suspense.run(tx, scope(through)),
    clearing: await PAYSTACK_CLEARING_CHECK.run(tx, scope(through)),
  })
  return {
    ...w,
    chidiSale,
    settle,
    queueUnknown,
    receipted,
    paystack,
    preview,
    match,
    sent,
    reverse,
    row,
    balance,
    gatewayCode,
    scope,
    checks,
  }
}
export type ResolveWorld = Awaited<ReturnType<typeof resolveWorld>>
