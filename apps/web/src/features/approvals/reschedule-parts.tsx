import { type ApprovalRequestDetail, RESCHEDULE_WORDS } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { buttonVariants } from '@vento/ui/ui/button'
import { RotateCcwIcon } from 'lucide-react'
import { HrefLink } from '@/components/href-link'
import { useFeature } from '@/features/availability/use-available-features'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { LazyRescheduleCompare } from './reschedule-compare-lazy'

type Detail = Pick<ApprovalRequestDetail, 'id' | 'status' | 'summary'>

/** The sale a reschedule request is about; null for every other request. */
export function rescheduleOf(detail: Detail): string | null {
  const ref = detail.summary.subjectRef
  return ref?.kind === 'reschedule' ? ref.subscriptionId : null
}

/** *Now* and *New* under the facts, for a reschedule request only (lazy). */
export function RescheduleSchedules({ detail }: { detail: Detail }) {
  if (!rescheduleOf(detail)) return null
  return <LazyRescheduleCompare requestId={detail.id} />
}

/**
 * **Ask again** on an expired reschedule (plan question 3): anyone with Sales edit, with `finance`
 * on, opens the sale on the sheet filled from this request. The server checks the rest (the sale
 * still active, nothing waiting) when the sheet opens.
 */
export function RescheduleAskAgain({ detail }: { detail: Detail }) {
  const saleId = rescheduleOf(detail)
  if (!saleId || detail.status !== 'expired') return null
  return <AskAgain saleId={saleId} requestId={detail.id} />
}

function AskAgain({ saleId, requestId }: { saleId: string; requestId: string }) {
  const access = useEffectiveAccess()
  const finance = useFeature('finance')
  if (!finance || !can(access.permissions, 'sales', 'edit')) return null
  return (
    <HrefLink
      href={`/sales/subscriptions/${saleId}?sheet=reschedule&again=${requestId}`}
      className={cn(buttonVariants({ variant: 'outline' }), 'w-fit max-md:h-11 max-md:w-full')}
    >
      <RotateCcwIcon aria-hidden />
      {RESCHEDULE_WORDS.buttons.askAgain}
    </HrefLink>
  )
}
