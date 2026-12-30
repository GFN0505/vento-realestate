import {
  Decimal,
  monthStart,
  nothingToRemitMessage,
  type PayRefusal,
  type RemitStart,
  remitBooksNotStartedMessage,
  remitReversalWaitingMessage,
  type remitStartInput,
  toMoneyString,
  whtAuthorityLabel,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { booksClosedError, closedFor, firstOpenDay, readBooks } from '@/modules/ledger/seam'
import { whtDueOn } from '@/platform/wht-due'
import { PAYMENT_REVERSE_ACTION, PAYMENT_TARGET } from '../bills/approvals-keys'
import { accountsOf } from '../bills/pay-read'
import { isLive } from '../bills/scope'
import { COVERED_BY, owedTo, type PeriodKey, periodBounds, taxCompany } from './scope'

// What a remittance would cover (Finance slice 10 plan §2 rule 1, §5 "Record remittance"; decision
// 0085): every live payment of the period with WHT owed to its authority, not covered by a live
// remittance, paid on or before the day. `remit` reads them after the organization lock, so no
// payment, reversal or other remittance can change the set until it commits; the sheet reads them
// without locks. Refusals come back as data, in the words `remit` would throw.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

export type Candidate = {
  id: string
  vendorId: string
  wht: string
  paidOn: string
  billNumber: string
}

/** The payments a remittance of `key` dated `paidOn` covers, paid on then payment order. */
export async function candidatesOf(
  tx: DbOrTx,
  organizationId: string,
  key: PeriodKey,
  paidOn: string,
): Promise<Candidate[]> {
  const { from, to } = periodBounds(key)
  const result = await tx.execute<{
    id: string
    vendor_id: string
    wht: string
    paid_on: string
    bill_number: string
  }>(sql`
    select p.id, p.vendor_id, p.wht_amount::text as wht, p.paid_on::text, b.number as bill_number
    from bill_payments p
    join vendor_bills b on b.organization_id = p.organization_id and b.id = p.bill_id
    ${COVERED_BY}
    where p.organization_id = ${organizationId} and p.entity_id = ${key.entityId}
      and p.wht_amount > 0 and p.paid_on >= ${from}::date and p.paid_on < ${to}::date
      and p.paid_on <= ${paidOn}::date and ${isLive('p.id')} and ${owedTo(key)}
      and cov.remittance_id is null
    order by p.paid_on, p.id`)
  return result.rows.map((r) => ({
    id: r.id,
    vendorId: r.vendor_id,
    wht: r.wht,
    paidOn: r.paid_on,
    billNumber: r.bill_number,
  }))
}

/** Σ WHT and the count, as the sheet shows and `remit` compares (rule 8). */
export function totalOf(candidates: readonly Candidate[]) {
  const amount = candidates.reduce((s, c) => s.plus(c.wht), new Decimal(0))
  return {
    amount: toMoneyString(amount),
    count: candidates.length,
    vendors: new Set(candidates.map((c) => c.vendorId)).size,
  }
}

/**
 * The first pending payment reversal on a candidate (rule 7), FOR UPDATE with `lock`: the
 * engine's decide locks the request, so an approval landing now waits for the remittance.
 */
export async function reversalWaitingOn(
  tx: DbOrTx,
  organizationId: string,
  candidates: readonly Candidate[],
  lock: boolean,
): Promise<{ requestId: string; payment: Candidate } | null> {
  if (candidates.length === 0) return null
  const ids = sql.join(
    candidates.map((c) => sql`${c.id}::uuid`),
    sql`, `,
  )
  const result = await tx.execute<{ id: string; subject_id: string }>(sql`
    select q.id, q.subject_id from approval_requests q
    where q.organization_id = ${organizationId} and q.action_key = ${PAYMENT_REVERSE_ACTION}
      and q.subject_type = ${PAYMENT_TARGET} and q.subject_id in (${ids})
      and q.status = 'pending'
    order by q.id
    ${lock ? sql`for update` : sql``}`)
  const first = result.rows
    .map((r) => ({ requestId: r.id, payment: candidates.find((c) => c.id === r.subject_id) }))
    .filter((r): r is { requestId: string; payment: Candidate } => r.payment !== undefined)
    .sort((a, b) => (a.payment.paidOn < b.payment.paidOn ? -1 : 1))[0]
  return first ?? null
}

/** Rule 7's refusal as data. */
export const waitingRefusal = (
  w: { requestId: string; payment: Candidate },
  key: PeriodKey,
): PayRefusal & { requestId: string } => ({
  reason: 'reversal_waiting',
  message: remitReversalWaitingMessage(
    w.payment.paidOn,
    w.payment.billNumber,
    monthStart(key.month),
  ),
  requestId: w.requestId,
})

/** `taxes.remitStart`. NOT_FOUND for a company out of scope. */
export async function remitStart(
  ctx: Ctx,
  input: z.output<typeof remitStartInput>,
  today: string,
): Promise<RemitStart> {
  const tx = ctx.db
  const org = ctx.organizationId
  const company = await taxCompany(tx, ctx, input.entityId, { write: true })
  const key: PeriodKey = input
  const from = monthStart(key.month)
  const paidOn = input.paidOn ?? today
  const books = await readBooks(tx, org, company.id, { lock: false })
  const candidates = await candidatesOf(tx, org, key, paidOn)
  const total = totalOf(candidates)
  const waiting = await reversalWaitingOn(tx, org, candidates, false)
  const label = whtAuthorityLabel(key.authority, key.state)
  const closed = closedFor(books, today)
  let blocked: RemitStart['blocked'] = null
  if (!books?.startedAt) {
    blocked = {
      reason: 'books_not_started',
      message: remitBooksNotStartedMessage(company.name),
      requestId: null,
    }
  } else if (closed) {
    blocked = {
      reason: closed,
      message: booksClosedError(books, closed, today).message,
      requestId: null,
    }
  } else if (waiting) {
    blocked = waitingRefusal(waiting, key)
  } else if (total.count === 0) {
    blocked = {
      reason: 'nothing_to_remit',
      message: nothingToRemitMessage(label, from, paidOn),
      requestId: null,
    }
  }
  const due = await whtDueOn(tx, key.authority, from)
  return {
    key: { entityId: key.entityId, month: key.month, authority: key.authority, state: key.state },
    companyName: company.name,
    authorityLabel: label,
    paidOn,
    ...total,
    dueOn: due.dueOn,
    today,
    firstDay: books ? firstOpenDay(books, from) : from,
    accounts: await accountsOf(tx, org, company.id, today),
    blocked,
  }
}
