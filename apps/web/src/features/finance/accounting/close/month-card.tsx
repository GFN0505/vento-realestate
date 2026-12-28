import { Link } from '@tanstack/react-router'
import { addDays, type CloseChecklist, type CompanyLock, monthLabel } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LockIcon } from 'lucide-react'
import { CLOSE_IDS } from './close-focus'
import { loadCloseSheets } from './close-sheets-door'
import { blockText, CLOSE_COPY, doneText, lockLabel, locksSpanText } from './close-words'
import { soFarText } from './lock-words'

const WHY_ID = 'close-lock-why'
const preload = () => void loadCloseSheets().catch(() => {})
const LINK =
  'inline-flex min-h-11 items-center rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

type Props = {
  c: CompanyLock
  through: string
  checklist: CloseChecklist | undefined
  /** The checklist couldn't load: Lock waits for it, and says so. */
  checklistFailed: boolean
  /** Accounting edit: the Lock button shows (off, with why, when the company can't lock). */
  canEdit: boolean
  onThrough: (through: string | undefined) => void
  onLock: () => void
}

/**
 * The month the page is about (board PeriodClose's header): "November 2026" with "6 of 8 done",
 * the bar, **Lock through** when more than one ended month waits, and **Lock November**. When
 * the company can't lock, the button stays (focusable) and says why beside it.
 */
export function MonthCard(props: Props) {
  const { c, through, checklist, checklistFailed, canEdit, onThrough, onLock } = props
  // Locking says what it saw, so it waits for the list: off while it loads, and why if it failed.
  const why = c.canLock ? (checklistFailed ? CLOSE_COPY.loadFirst : null) : blockText(c, through)
  const off = !c.canLock || !checklist
  const span = checklist?.span ?? cardSpan(c, through)
  const ended = c.lockable.includes(through)
  const allDone = checklist ? checklist.done === checklist.total : false
  return (
    <section
      aria-labelledby={CLOSE_IDS.month}
      className="flex flex-col gap-3.5 rounded-[12px] border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h2
            id={CLOSE_IDS.month}
            tabIndex={-1}
            className="font-heading font-semibold text-lg tracking-[-0.01em] outline-hidden"
          >
            {checklist?.span.label ?? monthLabel(through)}
          </h2>
          {checklist ? (
            <StatusBadge tone={!ended ? 'slate' : allDone ? 'emerald' : 'amber'} className="w-fit">
              {ended
                ? doneText(checklist.done, checklist.total)
                : soFarText(checklist.done, checklist.total)}
            </StatusBadge>
          ) : (
            !checklistFailed && <Skeleton aria-hidden className="h-5 w-24 rounded-full" />
          )}
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-end">
          {canEdit && c.lockable.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="close-through" className="font-medium text-[13px]">
                {CLOSE_COPY.lockThrough}
              </label>
              <NativeSelect
                id="close-through"
                name="through"
                value={through}
                onChange={(e) =>
                  onThrough(e.target.value === c.lockable[0] ? undefined : e.target.value)
                }
                className="sm:w-48"
              >
                {c.lockable.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          {canEdit && (
            <Button
              id={CLOSE_IDS.lock}
              onClick={() => !off && onLock()}
              onPointerEnter={preload}
              onFocus={preload}
              aria-disabled={off || undefined}
              aria-describedby={off && why ? WHY_ID : undefined}
              className="max-sm:h-11 max-sm:w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            >
              <LockIcon aria-hidden />
              {lockLabel(span)}
            </Button>
          )}
        </div>
      </div>
      <Progress done={checklist?.done} total={checklist?.total} />
      {checklist && span.from.slice(0, 7) !== span.through.slice(0, 7) && (
        <p className="text-[13px] text-muted-foreground">{locksSpanText(checklist.span)}</p>
      )}
      {canEdit && off && why && (
        <p
          id={WHY_ID}
          className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground"
        >
          {why}
          {(c.blocked === 'posting' || c.blocked === 'stopped') && (
            <Link
              to="/finance/accounting/books"
              search={{ entity: c.entityId }}
              preload="intent"
              className={LINK}
            >
              Open Books settings
            </Link>
          )}
        </p>
      )}
    </section>
  )
}

/** Before the list arrives: from the day after the lock (or the month's first day) to `through`. */
function cardSpan(c: CompanyLock, through: string) {
  const month = (d: string) => `${d.slice(0, 7)}-01`
  const from = c.lockedThrough ? addDays(c.lockedThrough, 1) : month(c.lockable[0] ?? through)
  return { from: from < through ? from : month(through), through }
}

/** The share done, in the success colour; the badge above says it in words. */
function Progress({ done, total }: { done?: number; total?: number }) {
  const share = done !== undefined && total ? Math.round((done / total) * 100) : 0
  return (
    <div aria-hidden className="h-2 overflow-hidden rounded-full bg-muted">
      <div
        className="h-full rounded-full bg-status-emerald transition-[width] duration-200 motion-reduce:transition-none"
        style={{ width: `${share}%` }}
      />
    </div>
  )
}
