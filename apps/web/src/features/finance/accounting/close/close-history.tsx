import { CLOSE_CHECK_TITLES, type CompanyLock, type LockEvent, moneyText } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { ChevronRightIcon, LockOpenIcon } from 'lucide-react'
import { CHECK_STATE_TEXT } from './check-words'
import { CLOSE_IDS } from './close-focus'
import { loadCloseSheets } from './close-sheets-door'
import { CLOSE_COPY, eventText } from './close-words'

/**
 * Locked months (plan §7): every lock and reopen, newest first, never changed. A lock opens to
 * what its checklist showed. **Reopen** at the head for Accounting edit while nothing waits.
 */
export function CloseHistory({ c, onReopen }: { c: CompanyLock; onReopen: () => void }) {
  return (
    <section aria-labelledby={CLOSE_IDS.history} className="flex flex-col gap-2.5">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2
          id={CLOSE_IDS.history}
          tabIndex={-1}
          className="font-heading font-semibold text-[15px] outline-hidden"
        >
          {CLOSE_COPY.history}
        </h2>
        {c.canReopen && (
          <Button
            id={CLOSE_IDS.reopen}
            variant="outline"
            onClick={onReopen}
            onPointerEnter={() => void loadCloseSheets().catch(() => {})}
            onFocus={() => void loadCloseSheets().catch(() => {})}
            className="max-md:h-11"
          >
            <LockOpenIcon aria-hidden />
            {CLOSE_COPY.reopen}
          </Button>
        )}
      </div>
      {c.history.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{CLOSE_COPY.noHistory}</p>
      ) : (
        <ol className="flex flex-col divide-y rounded-[12px] border bg-card">
          {c.history.map((e) => (
            <EventRow key={e.id} e={e} />
          ))}
        </ol>
      )}
    </section>
  )
}

function EventRow({ e }: { e: LockEvent }) {
  const words = eventText(e)
  return (
    <li className="flex flex-col gap-1 px-4 py-3 text-[13px] sm:px-5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-semibold text-sm">{words.months}</span>
        <StatusBadge tone={e.kind === 'locked' ? 'slate' : 'blue'}>
          {e.kind === 'locked' ? 'Locked' : 'Reopened'}
        </StatusBadge>
      </div>
      <p className="text-muted-foreground">{words.line}</p>
      {e.reason && <p className="[overflow-wrap:anywhere]">“{e.reason}”</p>}
      {e.kind === 'locked' && e.seen.length > 0 && (
        <details className="group">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 rounded-sm font-medium text-link outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8 [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon
              aria-hidden
              className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none"
            />
            {CLOSE_COPY.seen}
          </summary>
          <ul className="mt-1 flex flex-col gap-0.5 pl-5">
            {e.seen.map((s) => (
              <li key={s.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4">
                <span className="min-w-0">
                  {CLOSE_CHECK_TITLES[s.key]}
                  <span className="text-muted-foreground"> · {CHECK_STATE_TEXT[s.state]}</span>
                </span>
                <span className="text-right tabular-nums">
                  {s.amount !== null && s.state !== 'done' ? moneyText(s.amount, 'NGN') : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}
