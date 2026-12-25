import type { ApprovalActionKey } from '../approvals/catalog'
import { RESCHEDULE_WORDS } from './reschedule-words'

// A sale's Activity lines (Sales slice 8 plan §6), shared so the sale's Activity section and Ask
// (plan ask-brick-2, "Settled at plan time" 4) apply one rule: the server's plain words for every
// event, except a reschedule's own, which read as the spec writes them, and without the
// voided-rows twin a reschedule writes beside its own line. An expired request's note is the
// server's, as stored: neutral by construction (security L1, owner's decision), so it never names
// AML, held cash or a receipt, and nothing here adds those words.

export const RESCHEDULE_APPROVAL_ACTION: ApprovalActionKey = 'sales.schedule.reschedule'

const REQUESTED = 'sales.schedule.reschedule_requested'
const RESCHEDULED = 'sales.schedule.rescheduled'
const VOIDED = 'sales.schedule.voided'

/** Lines the spec's copy table doesn't spell out (logged in CHANGES). */
export const ACTIVITY_EXTRA_WORDS = {
  expired: 'Reschedule request expired',
  cancelled: 'Reschedule request cancelled',
  rejected: 'Reschedule request rejected',
} as const

/** What a line needs of an event: a page's `SubscriptionActivityEvent` fits, and so does Ask's. */
export type ActivityLineEvent = {
  action: string
  /** The server's words (`auditWhat` without the target label). */
  what: string
  actor: { name: string }
  /** For `approval.*` events: the request's action and its note; null otherwise. */
  approval: { actionKey: string; note: string | null } | null
}

export type ActivityLine = { title: string; note: string | null; by?: string }

/** The audit's words for the rows a reschedule voided (`paymentsWhat.scheduleVoided`). */
const ROWS_REPLACED = 'Replaced the unpaid rows with a new schedule'
const APPROVED_BY = ' · approved by '

/** A reschedule's own event, or a request about one (asked, cancelled, rejected, expired). */
export function isRescheduleEvent(e: Pick<ActivityLineEvent, 'action' | 'approval'>): boolean {
  return (
    e.action === REQUESTED ||
    e.action === RESCHEDULED ||
    e.approval?.actionKey === RESCHEDULE_APPROVAL_ACTION
  )
}

/**
 * The voided-rows line a reschedule writes beside its own: it says the same thing, so neither the
 * sale's Activity nor Ask shows it.
 */
export function isReplacedRowsTwin(e: Pick<ActivityLineEvent, 'action' | 'what'>): boolean {
  return e.action === VOIDED && e.what === ROWS_REPLACED
}

/**
 * The title, note and who of one event: the spec's words for a reschedule, the server's
 * otherwise. An applied reschedule is the approvers' doing, so they are named, not the asker.
 * An expiry keeps a plain title: the server's note says why, and **Ask again** is the action.
 */
export function activityLine(e: ActivityLineEvent): ActivityLine {
  if (e.action === REQUESTED)
    return { title: RESCHEDULE_WORDS.activity.asked(e.actor.name), note: null }
  if (e.action === RESCHEDULED) {
    const by = e.what.split(APPROVED_BY)[1]
    return { title: e.what, note: null, ...(by ? { by } : {}) }
  }
  if (e.approval?.actionKey !== RESCHEDULE_APPROVAL_ACTION) return { title: e.what, note: null }
  switch (e.action) {
    case 'approval.expired':
      return { title: ACTIVITY_EXTRA_WORDS.expired, note: e.approval.note }
    case 'approval.cancelled':
      return { title: ACTIVITY_EXTRA_WORDS.cancelled, note: null }
    case 'approval.rejected':
      return { title: ACTIVITY_EXTRA_WORDS.rejected, note: null }
    default:
      return { title: e.what, note: null }
  }
}
