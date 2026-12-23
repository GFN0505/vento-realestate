import { useQuery } from '@tanstack/react-query'
import {
  RESCHEDULE_REASON_LABELS,
  RESCHEDULE_WORDS,
  type RescheduleHistory,
  type SubscriptionDetail,
} from '@vento/shared'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { orpc } from '@/lib/orpc'
import { EarlierScheduleRows } from './earlier-schedule-rows'

type Version = RescheduleHistory['items'][number]

export function rescheduleHistoryQuery(subscriptionId: string) {
  return orpc.sales.reschedules.history.queryOptions({
    input: { subscriptionId },
    staleTime: 30_000,
    retry: 1,
  })
}

/**
 * **Earlier schedules (N)** under the Payment plan's rows (Sales slice 8 plan §6): a disclosure
 * whose versions load on first open. Each says when it ran from and was replaced, who asked and
 * approved, the reason and **Why?** (shown to everyone who sees the sale, owner's decision L4), and
 * its rows: what was paid, and the unpaid part the reschedule replaced, struck through. Nothing shows for a sale never rescheduled.
 */
export function EarlierSchedules({ s }: { s: Pick<SubscriptionDetail, 'id' | 'rescheduled'> }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  if (!s.rescheduled) return null
  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((on) => !on)}
        className="-ml-2 self-start max-md:h-11"
      >
        {open ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
        {RESCHEDULE_WORDS.card.earlier(s.rescheduled.count)}
      </Button>
      <div id={id} hidden={!open}>
        {open && <Versions subscriptionId={s.id} />}
      </div>
    </div>
  )
}

function Versions({ subscriptionId }: { subscriptionId: string }) {
  const query = useQuery(rescheduleHistoryQuery(subscriptionId))
  if (query.isError && !query.data) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-[13px] text-muted-foreground">
          Earlier schedules couldn't load. Check your connection and try again.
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
  if (!query.data) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3.5 w-1/2" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }
  return (
    <ol aria-label="Earlier schedules" className="flex flex-col gap-5">
      {query.data.items.map((v) => (
        <VersionItem key={v.version} v={v} />
      ))}
    </ol>
  )
}

function VersionItem({ v }: { v: Version }) {
  const title = RESCHEDULE_WORDS.card.version(v.version, v.months, v.firstDueOn, v.replacedOn)
  return (
    <li className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-[13px]">{title}</h3>
        <p className="text-muted-foreground text-xs">
          {RESCHEDULE_WORDS.card.people(v.askedBy, v.approvedBy)}
        </p>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[13px]">
        <dt className="text-muted-foreground">{RESCHEDULE_WORDS.fields.reason}</dt>
        <dd>{RESCHEDULE_REASON_LABELS[v.reason]}</dd>
        <dt className="text-muted-foreground">{RESCHEDULE_WORDS.fields.why}</dt>
        <dd className="wrap-anywhere">{v.note}</dd>
      </dl>
      <EarlierScheduleRows
        version={v.version}
        replacedOn={v.replacedOn}
        rows={v.rows}
        currency={v.currency}
      />
    </li>
  )
}
