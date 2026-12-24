import { Link } from '@tanstack/react-router'
import type { OwedRow } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { SendIcon } from 'lucide-react'
import { useId } from 'react'
import { OWED_COPY, owedLines } from './owed-words'

/* A Buyers who owe row's cells, shared by the table and the phone cards. */

export type OwedActions = {
  /** null: Send reminder isn't theirs (Finance create). */
  onRemind: ((row: OwedRow) => void) | null
  /** Sales view: the buyer's name opens the sale. */
  canOpenSale: boolean
  online: boolean
}

const nameLink =
  'rounded-sm font-semibold outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/** The buyer's name: a link to the sale for those who see Sales, plain text otherwise. */
export function BuyerName({
  row,
  canOpenSale,
  className,
}: {
  row: OwedRow
  canOpenSale: boolean
  className?: string
}) {
  if (!canOpenSale)
    return <span className={cn('break-words font-semibold', className)}>{row.buyer.name}</span>
  return (
    <Link
      to="/sales/subscriptions/{-$subscriptionId}"
      params={{ subscriptionId: row.subscriptionId }}
      search={(prev) => ({ entity: prev.entity, project: prev.project })}
      preload="intent"
      className={cn(nameLink, 'break-words', className)}
    >
      {row.buyer.name}
    </Link>
  )
}

/** The overdue amount over what falls due this week, then "≈ ₦…" for a foreign sale: whole. */
export function OwedAmount({ row }: { row: OwedRow }) {
  const { main, note, ngn } = owedLines(row)
  return (
    <>
      <span className="block whitespace-nowrap font-medium tabular-nums">
        {main}
        {row.overdue && <span className="sr-only"> overdue</span>}
      </span>
      {note && (
        <span className="block text-muted-foreground text-xs tabular-nums">
          {note.amount && <span className="whitespace-nowrap">{note.amount} </span>}
          <span className="whitespace-nowrap">{note.due}</span>
        </span>
      )}
      {ngn && (
        <span className="block whitespace-nowrap text-muted-foreground text-xs tabular-nums">
          {ngn}
        </span>
      )}
    </>
  )
}

/** **Send reminder**; off with "No email on file" when there's nowhere to send it. */
export function RemindButton({
  row,
  actions,
  className,
}: {
  row: OwedRow
  actions: OwedActions
  className?: string
}) {
  const why = useId()
  if (!actions.onRemind) return null
  const remind = actions.onRemind
  const noEmail = !row.buyer.hasEmail
  return (
    <span className={cn('flex flex-col items-stretch gap-1', className)}>
      <Button
        variant="outline"
        size="sm"
        disabled={noEmail || !actions.online}
        aria-describedby={noEmail ? why : undefined}
        aria-label={`Send reminder to ${row.buyer.name}`}
        onClick={() => remind(row)}
        className="max-md:h-11"
      >
        <SendIcon aria-hidden />
        {OWED_COPY.sendReminder}
      </Button>
      {noEmail && (
        <span id={why} className="text-center text-muted-foreground text-xs">
          {OWED_COPY.noEmail}
        </span>
      )}
    </span>
  )
}
