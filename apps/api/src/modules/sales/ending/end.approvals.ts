import {
  type ApprovalChange,
  dueDateText,
  END_REASON_LABELS,
  type EndKind,
  moneyText,
  type RefundQuoteView,
  subscriptionRef,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { ApprovalPlugin } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { contacts, entities, projects, subscriptions, unitAllocations, units } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { currentAllocationWhere } from '../allocation/ready'
import { SUBSCRIPTION_TARGET, subscriptionScope } from '../subscription-access'
import { applyEnding, type EndPayload, type EndResult, endPayload } from './apply-ending'
import { END_ACTION } from './blockers'

// `sales.subscription.end` (Sales slice 7 plan §5, decision 0051): ending a sale that took money.
// Finance, then Owner, by default; never on one person's word, never with nobody else to approve.
// What approvers see is worked out once, from the quote the server froze into the request (the
// changed deduction and its reason beside the terms' own figure). The last approval runs
// `applyEnding` as the maker, which checks everything again under its locks.

/**
 * The sale as the maker may see it (their entity and project limits apply); null outside scope.
 * Also the reschedule's approval facts (slice 8).
 */
export async function saleForApproval(tx: DbOrTx, ctx: ServiceContext, id: string) {
  const [row] = await tx
    .select({
      id: subscriptions.id,
      number: subscriptions.number,
      entityId: subscriptions.entityId,
      projectId: subscriptions.projectId,
      buyerName: contacts.name,
      unitNumber: units.number,
      projectName: projects.name,
      entityName: entities.name,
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
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, subscriptions.organizationId),
        eq(entities.id, subscriptions.entityId),
      ),
    )
    .where(and(subscriptionScope(ctx), eq(subscriptions.id, id)))
  return row ?? null
}

/** "Clause 9.2: 15% kept · ₦6,390,000.00", or the changed figure beside the terms' own. */
export function deductionLine(q: RefundQuoteView): string {
  const m = (v: string) => moneyText(v, q.currency)
  const terms = q.clause ? `Clause ${q.clause}: ${q.termsPercent}%` : `${q.termsPercent}%`
  if (q.changeReason === null) return `${terms} kept · ${m(q.kept)}`
  return `Changed: ${m(q.kept)} kept (terms: ${terms}, ${m(q.termsKept)}) · ${q.changeReason}`
}

const VERB: Readonly<Record<EndKind, string>> = { cancelled: 'Cancel', defaulted: 'Default' }

export const endPlugin: ApprovalPlugin<EndPayload, EndResult> = {
  key: END_ACTION,
  permission: { module: 'sales', action: 'edit' },
  payload: endPayload,
  subject: (p) => ({ type: SUBSCRIPTION_TARGET, id: p.subscriptionId }),
  async describe(tx, ctx, p) {
    const s = await saleForApproval(tx, ctx, p.subscriptionId)
    if (!s) throw notFound()
    const q = p.quote
    const ref = subscriptionRef(s.number)
    const [allocated] = await tx
      .select({ id: unitAllocations.id })
      .from(unitAllocations)
      .where(currentAllocationWhere(ctx.organizationId, s.id))
      .limit(1)
    const happens = [
      `${s.unitNumber} becomes available`,
      ...(allocated ? ['allocation withdrawn'] : []),
      'letters void',
    ].join(' · ')
    const changes: ApprovalChange[] = [
      { field: 'Buyer', before: null, after: s.buyerName },
      { field: 'Unit', before: null, after: `${s.unitNumber} · ${s.projectName} · ${ref}` },
      { field: 'Company', before: null, after: s.entityName },
      { field: 'Ends as', before: null, after: p.kind === 'cancelled' ? 'Cancelled' : 'Defaulted' },
      { field: 'Reason', before: null, after: END_REASON_LABELS[p.reason] },
      { field: 'Takes effect on', before: null, after: dueDateText(p.effectiveOn) },
    ]
    if (q) {
      const ngn = moneyText(q.receivedNgn, 'NGN')
      const received = moneyText(q.received, q.currency)
      changes.push(
        {
          field: 'Received',
          before: null,
          after: q.currency === 'NGN' ? ngn : `${received} (${ngn})`,
        },
        { field: 'Deduction', before: null, after: deductionLine(q) },
        { field: 'Refund due', before: null, after: moneyText(q.due, q.currency) },
      )
    }
    changes.push({ field: 'What happens', before: null, after: happens })
    return {
      entityId: s.entityId,
      projectId: s.projectId,
      summary: {
        title: `${VERB[p.kind]} ${ref} · ${s.buyerName}`,
        recordLabel: ref,
        recordLink: `/sales/subscriptions/${s.id}`,
        amount: q ? { value: q.received, currency: q.currency, ngnValue: q.receivedNgn } : null,
        changes,
        note: p.note,
      },
    }
  },
  // The engine already keeps the maker out; nobody else is excluded.
  excluded: async () => [],
  execute: (tx, ctx, p, meta) => applyEnding(tx, ctx, p, meta),
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== SUBSCRIPTION_TARGET) return { applies: false, entityId: null }
    const s = await saleForApproval(tx, ctx, subject.id)
    if (!s) throw notFound()
    return { applies: true, entityId: s.entityId, projectId: s.projectId }
  },
}
