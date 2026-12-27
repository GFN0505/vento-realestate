import {
  Decimal,
  type EndSubscriptionInput,
  type EndSubscriptionOutput,
  lagosTodayIso,
  subscriptionRef,
} from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import { expireOnRead, requestOrRun } from '@/approvals/engine'
import { StaleError } from '@/approvals/errors'
import { RAN_AT_ONCE } from '@/approvals/plugin'
import type { EmailMessage } from '@/email/mailer'
import { conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { assertOpen } from '@/modules/ledger/seam'
import { refundQuoteFor, subscriptionMoney } from '@/modules/payments/seam'
import { staleConflict } from '../allocation/allocate'
import { seamCtxOf, subscriptionTarget } from '../subscription-access'
import { getSubscription } from '../subscriptions-read'
import { applyEnding, type EndPayload, lockForEnding } from './apply-ending'
import { blockerConflict, blockersFrom, endFacts } from './blockers'
import { endPlugin } from './end.approvals'
import { assertEffectiveOn } from './quote'

// **Cancel subscription** / **Mark as defaulted** (Sales slice 7 plan §5, sales.edit). In one
// transaction under the ending's locks: the version the sheet saw, the money it showed, the
// blockers. Nothing received: the sale ends at once (the sheet confirmed it; no Undo, question 1).
// Money received: the quote is worked out here, on the server, and frozen into a
// `sales.subscription.end` request; nothing changes until its last approval. No email to the
// buyer either way (question 1); approvers' emails go after commit (router).

export type EndOutcome = Omit<EndSubscriptionOutput, 'subscription'> & { emails: EmailMessage[] }

function moneyMoved(ref: string, was: string, now: string) {
  return new Decimal(now).gt(was)
    ? conflict(
        'money_received',
        `A payment landed on ${ref} while you were here. Check the refund and send for approval.`,
      )
    : conflict(
        'money_received',
        `What ${ref} has received changed while you were here. Check it and try again.`,
      )
}

async function run(
  ctx: ServiceContext,
  input: EndSubscriptionInput,
  today: string,
): Promise<EndOutcome> {
  return ctx.db.transaction(async (tx) => {
    // An unswept request past its 7 days (a reschedule, or an ending) doesn't block (slice 8).
    await expireOnRead(tx, ctx.organizationId)
    const sub = await lockForEnding(tx, ctx, input.subscriptionId)
    const ref = subscriptionRef(sub.number)
    if (sub.version !== input.expectedVersion) throw staleConflict()
    assertEffectiveOn(input.effectiveOn, sub.subscribedOn, today)
    const money = (await subscriptionMoney(tx, ctx.organizationId, [sub], today)).get(sub.id)
    if (!money) throw new Error('end: no money read for the locked subscription')
    const [first] = blockersFrom(await endFacts(tx, ctx.organizationId, sub, input.kind, money))
    if (first) throw blockerConflict(first)
    if (money.received !== input.expectedReceived) {
      throw moneyMoved(ref, input.expectedReceived, money.received)
    }
    const base = {
      subscriptionId: sub.id,
      expectedVersion: sub.version,
      kind: input.kind,
      reason: input.reason,
      note: input.note,
      effectiveOn: input.effectiveOn,
    }
    if (money.received === '0.00') {
      const done = await applyEnding(tx, ctx, { ...base, quote: null }, RAN_AT_ONCE, today)
      return { outcome: 'ended', notice: done.notice, requestId: null, emails: [] }
    }
    const quote = await refundQuoteFor(
      tx,
      sub,
      input.kind,
      input.keptOverride ?? null,
      today,
      money,
    )
    if (!quote) throw new Error('end: money received but no quote')
    // The refund due posts dated the ending (0063): a date in a locked month, or on or before the
    // books' start, is refused now in the lock's words, not a week later when the request expires
    // (Finance slice 6 plan §5). The execute checks again (applyEnding → recordRefundDue).
    await assertOpen(tx, {
      organizationId: ctx.organizationId,
      entityId: sub.entityId,
      on: input.effectiveOn,
    })
    const payload: EndPayload = { ...base, quote }
    const out = await requestOrRun(tx, ctx, endPlugin, { payload, reason: input.note })
    // whenNoRule and whenNoApprover both refuse: with money received it never runs at once.
    if (out.ran) {
      return {
        outcome: 'ended',
        notice: out.result.notice,
        requestId: null,
        emails: out.result.emails,
      }
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.subscription.end_requested',
      actor: seamCtxOf(ctx).actor,
      target: subscriptionTarget(sub),
      metadata: {
        requestId: out.requestId,
        kind: input.kind,
        reason: input.reason,
        received: quote.received,
        currency: quote.currency,
        receivedNgn: quote.receivedNgn,
        kept: quote.kept,
        due: quote.due,
        changed: quote.changeReason !== null,
        entityId: sub.entityId,
        projectId: sub.projectId,
      },
    })
    return {
      outcome: 'sent_for_approval',
      notice: out.notice,
      requestId: out.requestId,
      emails: out.emails,
    }
  })
}

export async function endSubscription(
  ctx: ServiceContext,
  input: EndSubscriptionInput,
  today: string = lagosTodayIso(),
): Promise<EndOutcome> {
  try {
    return await run(ctx, input, today)
  } catch (error) {
    // At once, applyEnding's own re-checks can only differ from ours by a race we already lock
    // out; report it as the sale having changed, never as an internal error.
    if (error instanceof StaleError) throw staleConflict()
    throw error
  }
}

/** The sale as it now reads, with the outcome: what the router returns. */
export async function endSubscriptionAndRead(
  ctx: ServiceContext,
  input: EndSubscriptionInput,
): Promise<{ result: EndSubscriptionOutput; emails: EmailMessage[] }> {
  const { emails, ...outcome } = await endSubscription(ctx, input)
  return {
    result: { ...outcome, subscription: await getSubscription(ctx, input.subscriptionId) },
    emails,
  }
}
