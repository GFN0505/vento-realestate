import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { useState } from 'react'
import { ScheduleTable, type ScheduleTableRow } from '@/features/payments/schedule-table'
import { SHEET_COPY, W } from './reschedule-words'

const heading = 'font-heading font-semibold text-[15px]'

/**
 * *Now* and *New* (board ReschedulePlan): side by side from 1024 px, each folding at six rows with
 * **Show all N rows**. Below that the new rows come first (cards on phones) and the current
 * schedule waits behind **Show the current schedule** (board RescheduleMobile).
 */
export function RescheduleColumns({
  id,
  now,
  next,
  rateLine,
}: {
  id: string
  now: readonly ScheduleTableRow[]
  next: readonly ScheduleTableRow[]
  /** "at ₦1,960/£, CBN": the rate every "≈ ₦" in *New* uses; null for naira. */
  rateLine: string | null
}) {
  const [current, setCurrent] = useState(false)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
      <section aria-labelledby={`${id}-new`} className="flex min-w-0 flex-col gap-2 lg:order-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 id={`${id}-new`} className={heading}>
            {W.columns.new}
          </h3>
          {rateLine && <p className="text-muted-foreground text-xs">≈ ₦ {rateLine}</p>}
        </div>
        {next.length > 0 ? (
          <ScheduleTable caption={SHEET_COPY.newCaption} rows={next} dateColumn={false} />
        ) : (
          <p className="rounded-[10px] border border-dashed px-3.5 py-3 text-[13px] text-muted-foreground">
            {SHEET_COPY.noRows}
          </p>
        )}
      </section>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={current}
        aria-controls={`${id}-now-section`}
        onClick={() => setCurrent((on) => !on)}
        className="h-11 w-fit lg:hidden"
      >
        {current ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
        {current ? SHEET_COPY.hideCurrent : W.columns.showCurrent}
      </Button>
      <section
        id={`${id}-now-section`}
        aria-labelledby={`${id}-now`}
        className={cn('flex min-w-0 flex-col gap-2 lg:order-1', !current && 'max-lg:hidden')}
      >
        <h3 id={`${id}-now`} className={heading}>
          {W.columns.now}
        </h3>
        <ScheduleTable caption={SHEET_COPY.nowCaption} rows={now} dateColumn={false} />
      </section>
    </div>
  )
}
