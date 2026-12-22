import {
  amountNgn,
  buildReschedule,
  type Currency,
  Decimal,
  lagosTodayIso,
  RESCHEDULE_REASON_LABELS,
  RESCHEDULE_WORDS,
  type RequestRescheduleInput,
  type RequestRescheduleOutput,
  type RescheduleError,
  type RescheduleResult,
  subscriptionRef,
} from '@vento/shared'
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { expireOnRead, requestOrRun } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { scheduleReschedules, scheduleRows } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { badRequest, conflict } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { staleConflict } from '../allocation/allocate'
import {
  lockSubscription,
  type SubscriptionRecord,
  seamCtxOf,
  subscriptionTarget,
} from '../subscription-access'
import { getSubscription } from '../subscriptions-read'
import { rescheduleBlockerConflict } from './blockers'
import type { FrozenLine, ReschedulePayload } from './payload'
import { reschedulePlugin } from './reschedule.approvals'
import { type RescheduleState, rescheduleState } from './state'

// **Send for approval** on the reschedule sheet (Sales slice 8 plan §5), in one transaction under
// the subscription lock (FOR UPDATE, the first lock every money path takes; decision 0042 as
// amended): the version the sheet saw, the blockers, the money it showed, then the schedule
// rebuilt from the stored rows (never the browser's) and compared with the sheet's digest. The
// request freezes all of it (decision 0051's rule); nothing on the sale changes until its last
// approval. `whenNoRule` and `whenNoApprover` both refuse, so it never runs at once.

export type RequestOutcome = { requestId: string; notice: string; emails: EmailMessage[] }

/** The function's first field error as BAD_REQUEST, in its own words, with its own code. */
function fieldError(e: RescheduleError) {
  return badRequest(e.code, e.message)
}

/** Σ (amount − paid) over the live rows; with credit above 0 the money read can't be trusted. */
function moneyAddsUp(state: RescheduleState): boolean {
  const owed = state.facts.lines.reduce(
    (s, l) => s.plus(new Decimal(l.amount).minus(l.paid)),
    new Decimal(0),
  )
  return (
    new Decimal(state.money.credit).isZero() &&
    owed.eq(state.money.balance) &&
    new Decimal(state.facts.received).eq(state.money.received)
  )
}

/** The rows an earlier reschedule split (marked "part" in *Now* and *Earlier schedules*). */
async function partRowIds(tx: DbOrTx, organizationId: string, ids: readonly string[]) {
  if (ids.length === 0) return new Set<string>()
  const rows = await tx
    .select({ id: scheduleRows.id })
    .from(scheduleRows)
    .where(
      and(
        eq(scheduleRows.organizationId, organizationId),
        inArray(scheduleRows.id, [...ids]),
        isNotNull(scheduleRows.splitFromRowId),
      ),
    )
  return new Set(rows.map((r) => r.id))
}

/** What the reschedule replaces: the plan as sold, or the previous reschedule's months. */
async function replacedOf(tx: DbOrTx, sub: SubscriptionRecord) {
  const [last] = await tx
    .select({ months: scheduleReschedules.months, nextDueOn: scheduleReschedules.nextDueOn })
    .from(scheduleReschedules)
    .where(
      and(
        eq(scheduleReschedules.organizationId, sub.organizationId),
        eq(scheduleReschedules.subscriptionId, sub.id),
      ),
    )
    .orderBy(desc(scheduleReschedules.toVersion))
    .limit(1)
  return last
    ? { months: last.months, firstDueOn: last.nextDueOn }
    : { months: sub.months, firstDueOn: sub.firstInstalmentOn }
}

/** The approval amount: the balance, and in naira at the sale's own rate (refuses an overflow). */
function approvalAmount(sub: SubscriptionRecord, balance: string) {
  return {
    value: balance,
    currency: sub.currency as Currency,
    ngnValue: sub.fxRate ? amountNgn(balance, sub.fxRate) : balance,
  }
}

export function frozenPayload(
  sub: SubscriptionRecord,
  state: RescheduleState,
  built: RescheduleResult & { totals: NonNullable<RescheduleResult['totals']> },
  input: RequestRescheduleInput,
  parts: ReadonlySet<string>,
  replaced: ReschedulePayload['replaced'],
  today: string,
): ReschedulePayload {
  const { money, facts } = state
  const before: FrozenLine[] = facts.lines.map((l) => ({ ...l, part: parts.has(l.id) }))
  return {
    subscriptionId: sub.id,
    fromVersion: facts.revisions.count + 1,
    requestedOn: today,
    inputs: { months: input.months, nextDueOn: input.nextDueOn, reason: input.reason },
    note: input.note,
    money: {
      received: facts.received,
      receiptSet: facts.receiptSet,
      balance: built.totals.balance,
      credit: money.credit,
      currency: sub.currency as Currency,
    },
    rate:
      sub.fxRate && sub.fxRateSource && sub.fxRateDate
        ? { rate: sub.fxRate, source: sub.fxRateSource, date: sub.fxRateDate }
        : null,
    before,
    after: built.rows,
    voidIds: facts.voidIds,
    moves: facts.moves,
    digest: built.digest,
    totals: built.totals,
    overdue: money.overdue ? { amount: money.overdue.amount, days: money.overdue.days } : null,
    revisions: facts.revisions,
    replaced,
    amount: approvalAmount(sub, built.totals.balance),
  }
}

async function run(
  ctx: ServiceContext,
  input: RequestRescheduleInput,
  today: string,
): Promise<RequestOutcome> {
  return ctx.db.transaction(async (tx) => {
    // A request past its 7 days the daily sweep hasn't reached yet is expired, not waiting
    // (organization → request → subscription, as `decide` takes them).
    await expireOnRead(tx, ctx.organizationId)
    const sub = await lockSubscription(tx, ctx, input.subscriptionId)
    const ref = subscriptionRef(sub.number)
    if (sub.version !== input.expectedVersion) throw staleConflict()
    const state = await rescheduleState(tx, ctx.organizationId, sub, today)
    const [first] = state.blockers
    if (first) throw rescheduleBlockerConflict(first)
    // Before the money check: a payment landing (even one that leaves credit) is what the sheet
    // can recover from by refreshing.
    if (state.money.received !== input.expectedReceived) {
      throw conflict('schedule_changed', RESCHEDULE_WORDS.refusals.scheduleChanged(ref))
    }
    if (!moneyAddsUp(state)) {
      // Never expected: allocation fills the oldest row first. The audit trail records changes,
      // not refusals, so the error log is the trace (plan §5 step 4).
      logger.error('Reschedule money mismatch', {
        organizationId: ctx.organizationId,
        subscriptionId: sub.id,
      })
      throw conflict('money_mismatch', RESCHEDULE_WORDS.refusals.moneyMismatch)
    }
    const built = buildReschedule({
      lines: state.facts.lines,
      currency: sub.currency as Currency,
      ngnRate: sub.fxRate,
      months: input.months,
      nextDueOn: input.nextDueOn,
      today,
    })
    const [error] = built.errors
    if (error) throw fieldError(error)
    if (!built.totals) throw new Error('requestReschedule: no totals without errors or a refusal')
    if (built.digest !== input.digest) {
      throw conflict('schedule_changed', RESCHEDULE_WORDS.refusals.scheduleChanged(ref))
    }
    const parts = await partRowIds(
      tx,
      ctx.organizationId,
      state.facts.lines.map((l) => l.id),
    )
    const payload = frozenPayload(
      sub,
      state,
      { ...built, totals: built.totals },
      input,
      parts,
      await replacedOf(tx, sub),
      today,
    )
    const out = await requestOrRun(tx, ctx, reschedulePlugin, { payload, reason: input.note })
    // whenNoRule and whenNoApprover both refuse, so a reschedule never runs on one person's word.
    if (out.ran) throw new Error('requestReschedule: the action ran without an approval')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.schedule.reschedule_requested',
      actor: seamCtxOf(ctx).actor,
      target: subscriptionTarget(sub),
      metadata: {
        requestId: out.requestId,
        fromVersion: payload.fromVersion,
        balance: payload.money.balance,
        currency: sub.currency,
        amountNgn: payload.amount.ngnValue,
        fxRate: sub.fxRate,
        months: input.months,
        nextDueOn: input.nextDueOn,
        reason: input.reason,
        reasonLabel: RESCHEDULE_REASON_LABELS[input.reason],
        entityId: sub.entityId,
        projectId: sub.projectId,
      },
    })
    return { requestId: out.requestId, notice: out.notice, emails: out.emails }
  })
}

export function requestReschedule(
  ctx: ServiceContext,
  input: RequestRescheduleInput,
  today: string = lagosTodayIso(),
): Promise<RequestOutcome> {
  return run(ctx, input, today)
}

/** The request and the sale as it now reads: what the router returns (emails after commit). */
export async function requestRescheduleAndRead(
  ctx: ServiceContext,
  input: RequestRescheduleInput,
): Promise<{ result: RequestRescheduleOutput; emails: EmailMessage[] }> {
  const { emails, ...outcome } = await requestReschedule(ctx, input)
  return {
    result: { ...outcome, subscription: await getSubscription(ctx, input.subscriptionId) },
    emails,
  }
}
