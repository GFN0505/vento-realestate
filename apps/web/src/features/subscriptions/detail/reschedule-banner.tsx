import type { ApprovalActionKey, SubscriptionDetail } from '@vento/shared'
import { lagosDay } from '@vento/ui/lib/format'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { RESCHEDULE_PAGE_WORDS } from './reschedule/page-words'

/** The approval key, spelt out: the catalog lives in the approvals screens' chunks. */
const RESCHEDULE_ACTION: ApprovalActionKey = 'sales.schedule.reschedule'

/**
 * After **Cancel request** the banner leaves, so focus goes to the sale's ⋯ (where Reschedule plan
 * is again), or to the page title when there's no ⋯.
 */
function focusAfterCancel() {
  requestAnimationFrame(() => {
    const more = document.querySelector<HTMLElement>('[aria-label^="More actions for"]')
    const title = document.querySelector<HTMLElement>('h1')
    if (more) return more.focus()
    if (!title) return
    title.tabIndex = -1
    title.focus()
  })
}

/**
 * Under the header while a new schedule waits (Sales slice 8 plan §6): "New schedule waiting for
 * approval by Finance", "Asked by Grace Umeh on 20 Dec 2026. The current schedule stays until
 * it's approved.", **See the request** (whoever asked, or a likely approver) and **Cancel
 * request** (whoever asked). It all comes with the sale, so it needs no approvals read.
 */
export function RescheduleBanner({ s }: { s: Pick<SubscriptionDetail, 'pendingReschedule'> }) {
  const perms = useEffectiveAccess().permissions
  const pending = s.pendingReschedule
  if (!pending) return null
  // Finance, then Owner, by default: **See the request** only for the maker or a likely approver.
  const canApprove = can(perms, 'finance', 'approve') || can(perms, 'sales', 'approve')
  return (
    <WaitingForApproval
      what={RESCHEDULE_PAGE_WORDS.what}
      onCancelled={focusAfterCancel}
      actionKey={RESCHEDULE_ACTION}
      canOpen={pending.isOwn || canApprove}
      note={RESCHEDULE_PAGE_WORDS.asked(
        pending.askedBy,
        lagosDay.format(new Date(pending.requestedAt)),
      )}
      pending={pending}
    />
  )
}
