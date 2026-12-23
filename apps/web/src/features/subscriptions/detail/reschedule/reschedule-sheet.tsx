import { ORPCError } from '@orpc/client'
import { useQuery } from '@tanstack/react-query'
import type { Currency, SubscriptionDetail } from '@vento/shared'
import { CalendarSyncIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { SheetFrame } from '@/features/team/sheet-frame'
import { useVisualViewportHeight } from '@/lib/use-visual-viewport'
import { EndNote } from '../end-blocker'
import { RescheduleBlocked } from './reschedule-blocked'
import { RescheduleFooter } from './reschedule-footer'
import { RescheduleForm } from './reschedule-form'
import type { RescheduleSheetProps } from './reschedule-lazy'
import { SHEET_COPY, W } from './reschedule-words'
import { rescheduleStartQuery } from './use-reschedule'

/**
 * Reschedule plan (boards ReschedulePlan and RescheduleMobile, Sales slice 8 plan §6), a side sheet
 * at `?sheet=reschedule` (`&again=` fills it from an expired request), full screen on phones with
 * **Send for approval** stuck to the bottom. It reads the sale's live rows first and previews the
 * new schedule as it's typed; nothing changes until Finance approves. Closing with anything typed
 * asks first; Escape closes; focus goes back to ⋯.
 */
export function RescheduleSheet({ open, s, again, onClose, onAgainGone }: RescheduleSheetProps) {
  const guard: Guard = useRef(null)
  const height = useVisualViewportHeight(open)
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      {open && (
        <SheetFrame
          height={height}
          className="sm:w-[min(100vw,640px)] lg:w-[min(100vw,960px)]"
          title={W.title}
          description={<Subtitle s={s} />}
          lead={<CalendarSyncIcon aria-hidden className="size-5 text-brand" />}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            ;(event.currentTarget as HTMLElement | null)
              ?.querySelector<HTMLElement>('[data-slot="sheet-title"]')
              ?.focus()
          }}
          onCloseAutoFocus={(e) => {
            // Back to ⋯ when it's still there (opened from the menu, or by address).
            const more = document.querySelector<HTMLElement>(
              `[aria-label="More actions for ${s.number}"]`,
            )
            if (!more) return
            e.preventDefault()
            more.focus()
          }}
        >
          <Body s={s} again={again} guard={guard} onClose={onClose} onAgainGone={onAgainGone} />
        </SheetFrame>
      )}
    </Sheet>
  )
}

/**
 * "Tunde Bakare · Lekki Pearl C-09 · 12 months · ₦72,000,000.00", then how often before. The
 * figure is the contract total (price and charges): what the schedule's rows add up to, as the
 * plan card's "Received … of …" reads it, so a sale with a legal fee matches its rows.
 */
function Subtitle({ s }: { s: SubscriptionDetail }) {
  const place = `${s.project.name} ${s.unit.number}`
  const cur = s.currency as Currency
  const before = s.rescheduled ? W.before(s.rescheduled.count, s.rescheduled.lastOn) : null
  return (
    <>
      <span className="block">
        {W.header(s.buyer.name, place, s.plan.months, s.money.contractTotal, cur)}
      </span>
      {before && <span className="block">{before}</span>}
    </>
  )
}

/** A refusal (4xx) rather than a lost connection: retrying won't help. */
const refused = (error: unknown) => error instanceof ORPCError && error.status < 500

function Body({
  s,
  again,
  guard,
  onClose,
  onAgainGone,
}: Omit<RescheduleSheetProps, 'open'> & { guard: Guard }) {
  const start = useQuery(rescheduleStartQuery(s.id, again))
  const data = start.data
  // **Ask again** on a request that isn't this sale's, or no longer ended: start afresh.
  const againGone = again !== undefined && start.isError && refused(start.error)
  const told = useRef(false)
  useEffect(() => {
    if (!againGone || told.current) return
    told.current = true
    toast.info(SHEET_COPY.againGone)
    onAgainGone()
  }, [againGone, onAgainGone])
  if (start.isError && !data) {
    if (againGone) return <Loading />
    return (
      <div className="flex flex-1 flex-col gap-5">
        <EndNote message={SHEET_COPY.loadError}>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void start.refetch()}
            disabled={start.isFetching}
            className="w-fit max-md:h-11"
          >
            {SHEET_COPY.tryAgain}
          </Button>
        </EndNote>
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
  if (!data) return <Loading />
  const blocker = data.blockers[0]
  if (blocker) return <RescheduleBlocked s={s} blocker={blocker} onClose={onClose} />
  return <RescheduleForm s={s} start={data} again={again} guard={guard} onClose={onClose} />
}

/** The form's shape while the sale's rows load (no layout shift when they arrive). */
function Loading() {
  return (
    <div aria-hidden className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full max-md:hidden" />
      </div>
    </div>
  )
}
