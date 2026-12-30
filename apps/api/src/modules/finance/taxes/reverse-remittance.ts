import {
  periodLabel,
  remittanceAccountOffMessage,
  remittanceReversalPendingMessage,
  remittanceReversedMessage,
  type reverseRemittanceInput,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { requestOrRun } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import type { EmailMessage } from '@/email/mailer'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { booksClosedError, closedFor, readBooks } from '@/modules/ledger/seam'
import { lockOrganization } from '@/modules/organization/organization.service'
import { lagosTodayOf } from '../bills/void-approval'
import { REMITTANCE_REVERSE_ACTION, REMITTANCE_TARGET } from './approvals-keys'
import {
  lockedRemittance,
  remittanceAccountOff,
  remittanceFacts,
  remittanceReversalPlugin,
} from './remittance-reversal-approval'
import { taxCompany } from './scope'

// Reverse remittance (Finance slice 10 plan §5 "Reverse remittance", decision 0086): a live
// remittance's reversal goes for approval with a reason. Nothing changes while it waits; the last
// approval posts the mirror, cancels its credit notes and puts its payments back to remit
// (remittance-reversal-approval.ts). The company is checked in the asker's scope before anything
// answers, a refusal included. Lock order: the organization → this remittance's pending reversal
// FOR UPDATE → the company's posting lock (shared) and the books → the remittance FOR UPDATE.
// Refused when the remittance is reversed, a reversal waits, today (Lagos, database clock) is in
// a locked month, or an account on its entry is off: the mirror posts today, to the same accounts,
// and each is checked again on approval.

type Input = z.output<typeof reverseRemittanceInput>

export type RemittanceReversalAsked = { notice: string; emails: EmailMessage[] }

/** The remittance's pending reversal request FOR UPDATE, if any. */
async function reversalWaitingFor(tx: DbOrTx, organizationId: string, remittanceId: string) {
  const result = await tx.execute<{ id: string }>(sql`
    select q.id from approval_requests q
    where q.organization_id = ${organizationId} and q.action_key = ${REMITTANCE_REVERSE_ACTION}
      and q.subject_type = ${REMITTANCE_TARGET} and q.subject_id = ${remittanceId}
      and q.status = 'pending'
    for update`)
  return result.rows[0]?.id ?? null
}

/** `taxes.reverseRemittance`. See the contract for its refusals. */
export async function reverseRemittance(
  ctx: ServiceContext,
  input: Input,
): Promise<RemittanceReversalAsked> {
  const org = ctx.organizationId
  return ctx.db.transaction(async (tx) => {
    const head = await remittanceFacts(tx, ctx, input.remittanceId)
    if (!head) throw notFound()
    const company = await taxCompany(tx, ctx, head.entityId, { write: true })
    await lockOrganization(tx, org)
    const waiting = await reversalWaitingFor(tx, org, head.id)
    const r = await lockedRemittance(tx, org, head)
    if (!r) throw notFound()
    if (r.reversedOn) {
      throw conflict(
        'remittance_reversed',
        remittanceReversedMessage(r.periodMonth, r.authorityLabel, r.paidOn),
      )
    }
    if (waiting) {
      throw conflict(
        'reversal_pending',
        remittanceReversalPendingMessage(r.periodMonth, r.authorityLabel, r.paidOn),
        { requestId: waiting },
      )
    }
    const today = await lagosTodayOf(tx)
    const books = await readBooks(tx, org, company.id)
    const closed = closedFor(books, today)
    if (books && closed) throw booksClosedError(books, closed, today)
    const off = await remittanceAccountOff(tx, org, company.id, r.id)
    if (off) {
      throw conflict(
        'account_off',
        remittanceAccountOffMessage(`${off.code} ${off.name}`, company.name),
      )
    }
    const outcome = await requestOrRun(tx, ctx, remittanceReversalPlugin, {
      payload: { remittanceId: r.id, reason: input.reason },
      reason: input.reason,
    })
    // The action refuses with no rule and with nobody else to approve, so a remittance is never
    // reversed on one person's word: the engine either refused above or made a request.
    if (outcome.ran) throw new Error('a WHT remittance was reversed without a request')
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.wht_remittance.reversal_requested',
      actor: actorOf(ctx),
      target: {
        type: REMITTANCE_TARGET,
        id: r.id,
        label: `${periodLabel(r.periodMonth)} · ${r.authorityLabel}`,
      },
      metadata: {
        entityId: company.id,
        amount: r.amount,
        approvalRequestId: outcome.requestId,
        reason: input.reason,
      },
    })
    return { notice: outcome.notice, emails: outcome.emails }
  })
}
