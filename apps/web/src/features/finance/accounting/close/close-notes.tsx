import { Link } from '@tanstack/react-router'
import {
  type CloseChecklist,
  dueDateText,
  lateDeliveriesText,
  moneyText,
  waitingJournalsText,
} from '@vento/shared'
import { CLOSE_COPY } from './close-words'

const LINK =
  'rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * The checklist's two notes (plan §5): deliveries received in the months that posted after them
 * because the month was locked, and journals dated in the months still waiting for approval
 * (they expire if approved after the lock). Neither counts as open.
 */
export function CloseNotes({ checklist }: { checklist: CloseChecklist }) {
  const { late, waiting, waitingMore, span } = checklist
  if (late.count === 0 && waiting.length === 0) return null
  return (
    <div className="flex flex-col gap-4">
      {late.count > 0 && (
        <section aria-labelledby="close-late" className="flex flex-col gap-1.5">
          <h2 id="close-late" className="font-heading font-semibold text-[15px]">
            {CLOSE_COPY.late}
          </h2>
          <p className="text-[13px] text-muted-foreground">
            {lateDeliveriesText(span, late.count, late.amount)}
          </p>
          <ul className="flex flex-col divide-y rounded-lg border bg-card text-[13px]">
            {late.rows.map((d) => (
              <li
                key={d.entryId}
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-4 py-2.5 sm:px-5"
              >
                <span className="min-w-0">
                  <Link
                    to="/finance/accounting/journals/{-$entryId}"
                    params={{ entryId: d.entryId }}
                    preload="intent"
                    className={LINK}
                  >
                    {d.reference}
                  </Link>
                  <span className="block text-muted-foreground text-xs">
                    Received {dueDateText(d.receivedOn)} · posted {dueDateText(d.postedOn)}
                  </span>
                </span>
                <span className="self-center text-right tabular-nums">
                  {moneyText(d.amount, 'NGN')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {waiting.length > 0 && (
        <section aria-labelledby="close-waiting-journals" className="flex flex-col gap-1.5">
          <h2 id="close-waiting-journals" className="font-heading font-semibold text-[15px]">
            {CLOSE_COPY.waiting}
          </h2>
          <p className="text-[13px] text-muted-foreground">
            {waitingJournalsText(span, waiting.length + waitingMore)}
          </p>
          <WaitingList checklist={checklist} />
        </section>
      )}
    </div>
  )
}

/** Each waiting journal with its day, opening its request. Also listed in the lock sheet. */
export function WaitingList({ checklist }: { checklist: CloseChecklist }) {
  return (
    <ul className="flex flex-col gap-1 text-[13px]">
      {checklist.waiting.map((w) => (
        <li key={w.requestId} className="flex flex-wrap items-baseline gap-x-2">
          <Link to="/approvals" search={{ id: w.requestId }} className={LINK}>
            {w.kind === 'reverse' ? `Reversal: ${w.description}` : w.description}
          </Link>
          <span className="text-muted-foreground tabular-nums">{dueDateText(w.on)}</span>
        </li>
      ))}
      {checklist.waitingMore > 0 && (
        <li className="text-muted-foreground">and {checklist.waitingMore} more</li>
      )}
    </ul>
  )
}
