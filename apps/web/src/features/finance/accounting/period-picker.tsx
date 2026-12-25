import {
  EARLIEST_DATE,
  EARLIEST_DATE_MESSAGE,
  type LedgerPreset,
  PERIOD_BOTH_MESSAGE,
  PERIOD_ORDER_MESSAGE,
} from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { CalendarDaysIcon, CheckIcon, ChevronDownIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { type FormEvent, useId, useState } from 'react'
import { rangeText } from '../finance-words'

/*
 * A ledger view's period (Finance slice 4 plan §7): the presets first (This month · Last month ·
 * Year to date · Since the books started), then From / To. Journals may also show every date;
 * the account ledger (PR 4) always has one. The address holds it; this only proposes a change.
 */

export type Period = { from?: string; to?: string }

type Props = {
  value: Period
  onChange: (period: Period) => void
  presets: readonly LedgerPreset[]
  /** "All dates": the period can be left out. */
  allowAll?: boolean
  className?: string
}

export function PeriodPicker({ value, onChange, presets, allowAll = false, className }: Props) {
  const [open, setOpen] = useState(false)
  // Two presets can be the same days (Year to date and This month in January): the one picked
  // keeps the label and the tick.
  const [picked, setPicked] = useState<string>()
  const same = (p: LedgerPreset) => p.from === value.from && p.to === value.to
  const preset = presets.find((p) => p.key === picked && same(p)) ?? presets.find(same)
  const label = preset?.label ?? (rangeText(value.from, value.to) || 'All dates')
  const pick = (period: Period, key?: string) => {
    setPicked(key)
    onChange(period)
    setOpen(false)
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`Period: ${label}`}
        className={cn(
          'inline-flex h-11 min-w-0 items-center gap-2 rounded-md border border-input bg-card px-3 text-left text-sm outline-none transition-[border-color,box-shadow] hover:border-input-hover focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 md:h-10 md:text-[13px]',
          className,
        )}
      >
        <CalendarDaysIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate tabular-nums">{label}</span>
        <ChevronDownIcon aria-hidden className="ml-auto size-4 shrink-0 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Period"
          align="start"
          sideOffset={6}
          collisionPadding={16}
          className="z-50 w-[min(20rem,calc(100vw-2rem))] rounded-xl border bg-popover p-2 shadow-lg"
        >
          <ul aria-label="Periods" className="flex flex-col">
            {allowAll && (
              <PresetRow label="All dates" on={!value.from && !value.to} onPick={() => pick({})} />
            )}
            {presets.map((p) => (
              <PresetRow
                key={p.key}
                label={p.label}
                on={p === preset}
                onPick={() => pick({ from: p.from, to: p.to }, p.key)}
              />
            ))}
          </ul>
          <CustomRange value={value} onApply={pick} needBoth={!allowAll} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function PresetRow({ label, on, onPick }: { label: string; on: boolean; onPick: () => void }) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={on}
        onClick={onPick}
        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm outline-hidden transition-colors hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring sm:min-h-9 sm:text-[13px]"
      >
        {label}
        {on && <CheckIcon aria-hidden className="ml-auto size-4 text-brand" />}
      </button>
    </li>
  )
}

/** What's wrong with a custom period, said in place, before anything is asked of the server. */
function rangeError(from: string, to: string, needBoth: boolean): string | null {
  if (needBoth && (!from || !to)) return PERIOD_BOTH_MESSAGE
  if ((from && from < EARLIEST_DATE) || (to && to < EARLIEST_DATE)) return EARLIEST_DATE_MESSAGE
  if (from && to && from > to) return PERIOD_ORDER_MESSAGE
  return null
}

/**
 * From / To, applied together; Enter applies. A start after the end, or a missing end where the
 * view needs both, says so in place and keeps the picker open.
 */
function CustomRange({
  value,
  onApply,
  needBoth,
}: {
  value: Period
  onApply: (p: Period) => void
  needBoth: boolean
}) {
  const id = useId()
  const [from, setFrom] = useState(value.from ?? '')
  const [to, setTo] = useState(value.to ?? '')
  const [error, setError] = useState<string | null>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const wrong = rangeError(from, to, needBoth)
    if (wrong) return setError(wrong)
    onApply({ from: from || undefined, to: to || undefined })
  }
  const field = (key: 'from' | 'to', text: string, v: string, set: (v: string) => void) => (
    <label htmlFor={`${id}-${key}`} className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="font-semibold text-muted-foreground text-xs">{text}</span>
      <Input
        id={`${id}-${key}`}
        name={key}
        type="date"
        value={v}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => {
          set(e.target.value)
          setError(null)
        }}
        className="h-11 tabular-nums md:h-10"
      />
    </label>
  )
  return (
    <form noValidate onSubmit={submit} className="mt-2 flex flex-col gap-2 border-t px-1 pt-3">
      <div className="flex gap-2">
        {field('from', 'From', from, setFrom)}
        {field('to', 'To', to, setTo)}
      </div>
      <p id={`${id}-error`} className="min-h-4 text-destructive text-xs" aria-live="polite">
        {error}
      </p>
      <Button type="submit" variant="outline" size="sm" className="max-md:h-11">
        Apply dates
      </Button>
    </form>
  )
}
