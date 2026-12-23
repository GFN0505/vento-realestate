import {
  type ApprovalChange,
  type Currency,
  dueDateText,
  moneyText,
  RESCHEDULE_REASON_LABELS,
  RESCHEDULE_WORDS,
  subscriptionRef,
} from '@vento/shared'
import type { ApprovalPlugin } from '@/approvals/plugin'
import { notFound } from '@/lib/errors'
import { saleForApproval } from '../ending/end.approvals'
import { SUBSCRIPTION_TARGET } from '../subscription-access'
import { RESCHEDULE_ACTION } from './action'
import { type AppliedReschedule, applyReschedule } from './apply-reschedule'
import { type ReschedulePayload, reschedulePayload } from './payload'

// `sales.schedule.reschedule` (Sales slice 8 plan §5, spec *Maker-checker*): Finance by default,
// never the maker, refused with no rule or nobody else to approve. What approvers see is worked
// out once from the frozen request: the balance (it stays), monthly and end date old → new, what
// it clears, earlier reschedules, the reason and **Why?**. The schedules themselves sit beside it
// (`subjectRef`, read through `sales.reschedules.requestView`). The last approval runs
// `applyReschedule` as the maker, which checks everything again under its locks.

/** "₦29,400,000.00 · stays the same"; a foreign plan adds "≈ ₦38,416,000". */
function balanceLine(p: ReschedulePayload): string {
  const cur = p.money.currency as Currency
  const shown = RESCHEDULE_WORDS.balanceWithNaira(
    p.money.balance,
    cur,
    cur === 'NGN' ? null : p.amount.ngnValue,
  )
  return `${shown} · stays the same`
}

/** "never", "once, last on 22 Mar 2027", "twice, last on …": the shared words without the label. */
function beforeLine(p: ReschedulePayload): string {
  return RESCHEDULE_WORDS.beforeFact(p.revisions.count, p.revisions.lastOn).replace(
    'Rescheduled before: ',
    '',
  )
}

/** The facts table, field by field (spec *UI copy*, Approval detail). */
export function rescheduleChanges(
  p: ReschedulePayload,
  sale: { buyerName: string; unitNumber: string; projectName: string; entityName: string },
  ref: string,
): ApprovalChange[] {
  const cur = p.money.currency as Currency
  const m = (v: string) => moneyText(v, cur)
  const t = p.totals
  const fact = (field: string, after: string, before: string | null = null): ApprovalChange => ({
    field,
    before,
    after,
  })
  const overdue = p.overdue
    ? `${m(p.overdue.amount)} · ${p.overdue.days} ${p.overdue.days === 1 ? 'day' : 'days'} · cleared by this`
    : 'None'
  const changes: ApprovalChange[] = [
    fact('Buyer', sale.buyerName),
    fact('Unit', `${sale.unitNumber} · ${sale.projectName} · ${ref}`),
    fact('Company', sale.entityName),
    fact('Balance', balanceLine(p)),
    fact('Monthly', m(t.regular), m(t.oldMonthly)),
    fact('Ends', dueDateText(t.lastDueOn), dueDateText(t.oldEndsOn)),
    fact('New schedule', `${t.months} monthly from ${dueDateText(t.firstDueOn)}`),
    fact('Overdue now', overdue),
    fact('Rescheduled before', beforeLine(p)),
    fact('Reason', RESCHEDULE_REASON_LABELS[p.inputs.reason]),
  ]
  if (t.partRows.length > 0) {
    changes.push(
      fact('Part rows', t.partRows.map((r) => `${r.label}: ${m(r.paid)} paid stays`).join(' · ')),
    )
  }
  if (t.movedCharges.length > 0) {
    changes.push(
      fact(
        'Charges moved',
        t.movedCharges.map((c) => RESCHEDULE_WORDS.chargeMoves(c, cur)).join(' '),
      ),
    )
  }
  changes.push(fact('Interest and charges', 'None added'))
  return changes
}

export const reschedulePlugin: ApprovalPlugin<ReschedulePayload, AppliedReschedule> = {
  key: RESCHEDULE_ACTION,
  // Its expiry notes say what to do next, so the approval detail shows them (PR 7).
  ownStaleNote: true,
  permission: { module: 'sales', action: 'edit' },
  payload: reschedulePayload,
  subject: (p) => ({ type: SUBSCRIPTION_TARGET, id: p.subscriptionId }),
  async describe(tx, ctx, p) {
    const s = await saleForApproval(tx, ctx, p.subscriptionId)
    if (!s) throw notFound()
    const ref = subscriptionRef(s.number)
    return {
      entityId: s.entityId,
      projectId: s.projectId,
      summary: {
        title: RESCHEDULE_WORDS.approval.title(ref),
        recordLabel: ref,
        recordLink: `/sales/subscriptions/${s.id}`,
        amount: p.amount,
        changes: rescheduleChanges(p, s, ref),
        note: p.note,
        actionLabel: RESCHEDULE_WORDS.buttons.approve,
        subjectRef: { kind: 'reschedule', subscriptionId: s.id },
      },
    }
  },
  // The engine already keeps the maker out; nobody else is excluded.
  excluded: async () => [],
  execute: (tx, ctx, p, meta) => applyReschedule(tx, ctx, p, meta),
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== SUBSCRIPTION_TARGET) return { applies: false, entityId: null }
    const s = await saleForApproval(tx, ctx, subject.id)
    if (!s) throw notFound()
    return { applies: true, entityId: s.entityId, projectId: s.projectId }
  },
}
