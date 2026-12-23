import type { RescheduleBlocker, SubscriptionDetail } from '@vento/shared'
import { ScheduleTable } from '@/features/payments/schedule-table'
import { BlockerNote } from '../end-blocker'
import { RescheduleFooter } from './reschedule-footer'
import { nowRows } from './reschedule-values'
import { SHEET_COPY } from './reschedule-words'

/**
 * Something's in the way (spec *Blockers*): the server's sentence with where to act, and the
 * current schedule for reference. No fields, preview or **Why?**: nothing here can be sent, so
 * only **Keep schedule** stays.
 */
export function RescheduleBlocked({
  s,
  blocker,
  onClose,
}: {
  s: SubscriptionDetail
  blocker: RescheduleBlocker
  onClose: () => void
}) {
  const own = blocker.reason === 'reschedule_waiting' && s.pendingReschedule?.isOwn === true
  return (
    <div className="flex flex-1 flex-col gap-5">
      <BlockerNote blocker={blocker} ownRequest={own} />
      <section aria-labelledby="reschedule-current" className="flex min-w-0 flex-col gap-2">
        <h3 id="reschedule-current" className="font-heading font-semibold text-[15px]">
          {SHEET_COPY.nowCaption}
        </h3>
        <ScheduleTable caption={SHEET_COPY.nowCaption} rows={nowRows(s)} />
      </section>
      <RescheduleFooter
        blocked
        chain={null}
        refusedByRule={null}
        error={null}
        pending={false}
        onKeep={onClose}
      />
    </div>
  )
}
