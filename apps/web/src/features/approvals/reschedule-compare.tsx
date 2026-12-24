import { ORPCError } from '@orpc/client'
import { useQuery } from '@tanstack/react-query'
import { RESCHEDULE_WORDS, type RescheduleRequestView } from '@vento/shared'
import { isNotFound } from '@vento/ui/lib/error-data'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { ScheduleTable } from '@/features/payments/schedule-table'
import { SHEET_COPY } from '@/features/subscriptions/detail/reschedule/reschedule-words'
import { orpc } from '@/lib/orpc'
import { compareRateLine, newRows, nowRows } from './reschedule-compare-rows'
import { RescheduleCompareSkeleton } from './reschedule-compare-skeleton'

const { columns } = RESCHEDULE_WORDS

/** Kept here: a new export from `lib/error-data` would ride in Home's first load. */
const isForbidden = (error: unknown) => error instanceof ORPCError && error.code === 'FORBIDDEN'

const heading = 'font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]'

export function rescheduleRequestViewQuery(requestId: string) {
  return orpc.sales.reschedules.requestView.queryOptions({
    input: { requestId },
    // Frozen at request time: it never changes under the approver.
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  })
}

/**
 * The approval detail's schedules for a reschedule (board Approvals, Sales slice 8 plan §6):
 * *Now* and *New* side by side once the pane fits both tables (896 px: a Now row with a part
 * label and "Partially paid" needs ~400 px), stacked below that, under the facts table (balance,
 * monthly, ends, overdue cleared, reschedules before come from the request's summary). On phones
 * *New* shows and the current schedule waits behind **Show the current schedule**.
 */
export function RescheduleCompare({ requestId }: { requestId: string }) {
  const query = useQuery(rescheduleRequestViewQuery(requestId))
  // Someone who can see the request but not the sale's schedule reads the facts alone: no
  // Try again that could never work.
  if (query.isError && (isNotFound(query.error) || isForbidden(query.error))) return null
  if (query.isError && !query.data) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-[13px] text-muted-foreground">
          The schedules couldn't load. Check your connection and try again.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!query.data) return <RescheduleCompareSkeleton />
  return <Compare v={query.data} />
}

/** Once decided or expired the frozen rows are history: *When asked*, not *Now*. */
export const WHEN_ASKED = 'When asked'

function Compare({ v }: { v: RescheduleRequestView }) {
  const [current, setCurrent] = useState(false)
  const id = useId()
  const nowRef = useRef<HTMLElement>(null)
  const nowTitle = v.status === 'pending' ? columns.now : WHEN_ASKED
  const rate = compareRateLine(v)
  // Phones: the revealed schedule opens below the new rows, so bring it into view.
  useEffect(() => {
    if (!current) return
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    nowRef.current?.scrollIntoView?.({ block: 'start', behavior: still ? 'auto' : 'smooth' })
  }, [current])
  return (
    <div className="@container flex flex-col gap-2">
      {/* Now | New once both tables fit, stacked below; on phones New leads and Now waits. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @4xl:grid-cols-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={current}
          aria-controls={id}
          onClick={() => setCurrent((on) => !on)}
          className="h-11 w-full md:hidden"
        >
          {current ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          {current ? SHEET_COPY.hideCurrent : columns.showCurrent}
        </Button>
        <section
          ref={nowRef}
          id={id}
          aria-label={`${nowTitle} schedule`}
          className={cn('flex min-w-0 scroll-mt-4 flex-col gap-2', !current && 'max-md:hidden')}
        >
          <h3 className={heading}>{nowTitle}</h3>
          <ScheduleTable caption={`${nowTitle} schedule`} rows={nowRows(v)} dateColumn={false} />
        </section>
        <section
          aria-label={`${columns.new} schedule`}
          className="flex min-w-0 flex-col gap-2 max-md:order-first"
        >
          <h3 className={heading}>{columns.new}</h3>
          <ScheduleTable caption={`${columns.new} schedule`} rows={newRows(v)} dateColumn={false} />
        </section>
      </div>
      {rate && <p className="text-muted-foreground text-xs">≈ ₦ {rate}</p>}
      <p className="text-muted-foreground text-xs">{RESCHEDULE_WORDS.noCharges}</p>
    </div>
  )
}
