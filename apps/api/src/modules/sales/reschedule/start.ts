import {
  type Currency,
  lagosTodayIso,
  RESCHEDULE_DEFAULT_REASON,
  type RescheduleStart,
  rescheduleDefaults,
  type StartRescheduleInput,
} from '@vento/shared'
import { and, eq, ne } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { expireOnRead } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { approvalRequests, contacts, projects, subscriptions, units } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { SUBSCRIPTION_TARGET, subscriptionScope } from '../subscription-access'
import { RESCHEDULE_ACTION } from './action'
import { reschedulePayload } from './payload'
import { rescheduleState } from './state'

// The reschedule sheet (Sales slice 8 plan §5): one read, without locks, of the sale's live rows
// with what's paid, the money, the blockers and the defaults, so the browser previews the new
// schedule with the shared function (no request per keystroke). With `again`, an ended request of
// this sale fills the sheet (**Ask again**, plan question 3: anyone who could ask). The request
// checks everything again under the subscription lock.

type StartCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

async function saleOf(db: DbOrTx, ctx: StartCtx, id: string) {
  const [row] = await db
    .select({
      sub: subscriptions,
      buyerName: contacts.name,
      unitNumber: units.number,
      projectName: projects.name,
    })
    .from(subscriptions)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, subscriptions.organizationId),
        eq(contacts.id, subscriptions.contactId),
      ),
    )
    .innerJoin(
      units,
      and(
        eq(units.organizationId, subscriptions.organizationId),
        eq(units.id, subscriptions.unitId),
      ),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, subscriptions.organizationId),
        eq(projects.id, subscriptions.projectId),
      ),
    )
    .where(and(subscriptionScope(ctx), eq(subscriptions.id, id)))
  if (!row) throw notFound()
  return row
}

/** An ended reschedule request of this sale (never a waiting one); NOT_FOUND otherwise. */
async function againOf(db: DbOrTx, organizationId: string, subscriptionId: string, id: string) {
  const [row] = await db
    .select({ payload: approvalRequests.payload })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, organizationId),
        eq(approvalRequests.id, id),
        eq(approvalRequests.actionKey, RESCHEDULE_ACTION),
        eq(approvalRequests.subjectType, SUBSCRIPTION_TARGET),
        eq(approvalRequests.subjectId, subscriptionId),
        ne(approvalRequests.status, 'pending'),
      ),
    )
  const parsed = row ? reschedulePayload.safeParse(row.payload) : null
  if (!parsed?.success) throw notFound()
  const p = parsed.data
  return {
    months: p.inputs.months,
    nextDueOn: p.inputs.nextDueOn,
    reason: p.inputs.reason,
    note: p.note,
  }
}

export async function startReschedule(
  ctx: StartCtx,
  input: StartRescheduleInput,
  today: string = lagosTodayIso(),
): Promise<RescheduleStart> {
  // Before the read-only snapshot: a request past its 7 days isn't waiting (nor refused for Ask
  // again) just because the daily sweep hasn't run.
  await expireOnRead(ctx.db, ctx.organizationId)
  return consistentRead(ctx.db, async (db) => {
    const { sub, buyerName, unitNumber, projectName } = await saleOf(db, ctx, input.subscriptionId)
    const again = input.again ? await againOf(db, ctx.organizationId, sub.id, input.again) : null
    const { money, facts, blockers } = await rescheduleState(db, ctx.organizationId, sub, today)
    const lines = facts.lines.map(({ status: _status, ...line }) => line)
    const defaults = rescheduleDefaults(lines, today)
    return {
      subscription: {
        id: sub.id,
        number: sub.number,
        buyerName,
        unitNumber,
        projectName,
        planMonths: sub.months,
        contractTotal: money.contractTotal,
        version: sub.version,
      },
      currency: sub.currency as Currency,
      rate:
        sub.fxRate && sub.fxRateSource && sub.fxRateDate
          ? { rate: sub.fxRate, source: sub.fxRateSource, date: sub.fxRateDate }
          : null,
      today,
      received: money.received,
      balance: money.balance,
      credit: money.credit,
      lines,
      defaults: { ...defaults, reason: RESCHEDULE_DEFAULT_REASON },
      again,
      before: facts.revisions,
      blockers,
    }
  })
}
