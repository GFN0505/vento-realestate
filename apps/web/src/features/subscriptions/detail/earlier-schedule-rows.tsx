import {
  type Currency,
  Decimal,
  dueDateText,
  moneyText,
  RESCHEDULE_WORDS,
  type RescheduleShownRow,
} from '@vento/shared'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { scheduleWindow } from '@/features/payments/schedule-window'

const LIMIT = 6

/** Words this card adds (logged in CHANGES). */
export const EARLIER_WORDS = {
  replacedOn: (on: string) => `Replaced ${dueDateText(on)}`,
  replaced: 'replaced',
  paid: (amount: string, cur: Currency) => `${moneyText(amount, cur)} paid`,
} as const

/**
 * One replaced version's rows (Sales slice 8 plan §6, UI review): paid money stays as it was,
 * never struck; only the unpaid part the reschedule replaced is struck through. Opens as the
 * live plan card does: earlier paid rows fold under **Show N paid rows**, then six rows and
 * **Show all N rows** (**Show fewer** folds them again; focus stays on the button).
 */
export function EarlierScheduleRows({
  version,
  replacedOn,
  rows,
  currency,
}: {
  version: number
  replacedOn: string
  rows: readonly RescheduleShownRow[]
  currency: Currency
}) {
  const [all, setAll] = useState(false)
  const [earlier, setEarlier] = useState(false)
  const win = scheduleWindow(rows, LIMIT)
  const start = earlier ? 0 : win.start
  const shown = rows.slice(start, all ? rows.length : win.end)
  const label = EARLIER_WORDS.replacedOn(replacedOn)
  return (
    <div className="flex flex-col gap-2">
      <p className="font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]">
        {label}
      </p>
      {win.start > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={earlier}
          onClick={() => setEarlier((on) => !on)}
          className="-ml-2 self-start max-md:h-11"
        >
          {earlier ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          {earlier ? 'Hide' : 'Show'} {win.start === 1 ? '1 paid row' : `${win.start} paid rows`}
        </Button>
      )}
      <ul
        aria-label={`Version ${version} rows · ${label}`}
        className="flex flex-col divide-y rounded-[10px] border bg-muted/40"
      >
        {shown.map((r) => (
          // Frozen rows have no ids; a label is unique in a version once "part" is added.
          <Row key={`${r.label}·${r.part}·${r.dueOn}`} r={r} currency={currency} />
        ))}
      </ul>
      {(all || start + shown.length < rows.length) && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={all}
          onClick={() => setAll((on) => !on)}
          className="-ml-2 self-start max-md:h-11"
        >
          {all ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          {all ? 'Show fewer' : RESCHEDULE_WORDS.showAll(rows.length)}
        </Button>
      )}
    </div>
  )
}

function Row({ r, currency }: { r: RescheduleShownRow; currency: Currency }) {
  const paid = new Decimal(r.paid)
  const rest = new Decimal(r.amount).minus(paid)
  const money = (v: string) => moneyText(v, currency)
  return (
    <li className="flex items-start justify-between gap-3 px-3.5 py-2 text-[13px]">
      <span className="flex min-w-0 flex-col">
        <span>
          {r.label}
          {r.part && (
            <span className="text-muted-foreground">{` · ${RESCHEDULE_WORDS.card.part}`}</span>
          )}
        </span>
        <span className="text-muted-foreground text-xs tabular-nums">{dueDateText(r.dueOn)}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end text-right tabular-nums">
        {paid.isZero() ? (
          <del className="text-muted-foreground">{money(r.amount)}</del>
        ) : (
          <span className="font-medium">{money(r.amount)}</span>
        )}
        <span className="text-muted-foreground text-xs">
          {paid.isZero() ? (
            EARLIER_WORDS.replaced
          ) : (
            <>
              {EARLIER_WORDS.paid(r.paid, currency)}
              {rest.gt(0) && (
                <>
                  {' · '}
                  <del>{money(rest.toFixed(2))}</del> {EARLIER_WORDS.replaced}
                </>
              )}
            </>
          )}
        </span>
      </span>
    </li>
  )
}
