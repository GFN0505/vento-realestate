import { unitFor } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { MinusIcon, PlusIcon } from 'lucide-react'
import { chipClass, FieldError } from '../site-diary/form/choice-chips'
import {
  milliToPercent,
  parseMilli,
  percentToMilli,
  plainQuantity,
  quantityWords,
} from './goods-quantity'
import { GoodsRejection } from './goods-rejection'
import type { LineValues, SetupLine } from './goods-values'

type Props = {
  index: number
  line: SetupLine
  value: LineValues
  /** What's left to arrive (less what waits on this phone), and what waits, in thousandths. */
  left: number
  queued: number
  /** This line's problems, by field: `accepted`, `rejected`, `rejectReason`, `rejectNote`. */
  problems: Record<string, string | undefined>
  onChange: (patch: Partial<LineValues>) => void
  onBlur: (field: string) => void
}

const step =
  'flex size-12 shrink-0 items-center justify-center text-foreground outline-hidden transition-colors hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-muted disabled:opacity-40 [&_svg]:size-5'

const field = 'flex min-w-0 flex-col gap-1.5'
const label = 'font-semibold text-[13px]'

/**
 * One PO line (board GoodsReceived, "What arrived"): Accepted pre-filled with what's left, with a
 * stepper; a work line certifies a quantity or a percent of the order; Rejected, and why.
 */
export function GoodsLine({ index, line, value, left, queued, problems, onChange, onBlur }: Props) {
  const id = `goods-line-${index}`
  const work = line.kind === 'work'
  const accepted = parseMilli(value.accepted)
  const unit = (milli: number) => unitFor(line.unit, plainQuantity(milli))
  const errorId = (name: string) => (problems[name] ? `${id}-${name}-error` : undefined)
  const stepTo = (milli: number) => onChange({ accepted: plainQuantity(Math.max(0, milli)) })
  const one = unitFor(line.unit, '1')
  const verb = work ? 'certified' : 'accepted'
  // Back from %: the quantity box shows what the percent came to, never a stale figure.
  const switchTo = (mode: LineValues['mode']): Partial<LineValues> => {
    if (mode === 'percent') return { mode, percent: milliToPercent(line.quantity, accepted ?? 0) }
    const certified = percentToMilli(line.quantity, value.percent)
    return value.mode === 'percent' && certified !== null
      ? { mode, accepted: plainQuantity(certified) }
      : { mode }
  }

  return (
    <li className="flex flex-col gap-4 rounded-[14px] border bg-card p-4">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-sm leading-snug">{line.description}</h3>
        <p className="text-muted-foreground text-xs tabular-nums">
          Ordered {quantityWords(parseMilli(line.quantity) ?? 0)}{' '}
          {unitFor(line.unit, line.quantity)} · {quantityWords(left)} left
          {queued > 0 && ` · ${quantityWords(queued)} waiting on this phone`}
        </p>
      </div>

      <div className={field}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={`${id}-accepted`} className={label}>
            {work ? 'Work certified' : 'Accepted'}
          </label>
          {work && (
            <fieldset className="flex gap-1.5">
              <legend className="sr-only">Certify as</legend>
              {(['quantity', 'percent'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={value.mode === mode}
                  className={cn(chipClass(value.mode === mode), 'px-3')}
                  onClick={() => onChange(switchTo(mode))}
                >
                  {mode === 'percent' ? '%' : line.unit}
                </button>
              ))}
            </fieldset>
          )}
        </div>
        {value.mode === 'percent' ? (
          <div className="flex items-center gap-3">
            <div className="relative w-32">
              <Input
                id={`${id}-accepted`}
                name={`${id}-percent`}
                inputMode="decimal"
                autoComplete="off"
                value={value.percent}
                onChange={(e) => onChange({ percent: e.target.value })}
                onBlur={() => onBlur('accepted')}
                aria-invalid={problems.accepted ? true : undefined}
                aria-describedby={errorId('accepted')}
                className="h-12 pr-8 text-lg tabular-nums"
              />
              <span aria-hidden className="absolute inset-y-0 right-3 flex items-center text-sm">
                %
              </span>
            </div>
            {accepted !== null && (
              <span className="text-muted-foreground text-sm tabular-nums">
                = {quantityWords(accepted)} {unit(accepted)}
              </span>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <div className="flex w-fit items-center overflow-hidden rounded-[10px] border bg-card">
              <button
                type="button"
                aria-label={`One fewer ${one} ${verb}`}
                className={step}
                disabled={(accepted ?? 0) <= 0}
                onClick={() => stepTo((accepted ?? 0) - 1000)}
              >
                <MinusIcon aria-hidden />
              </button>
              <input
                id={`${id}-accepted`}
                name={`${id}-accepted`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={value.accepted}
                onChange={(e) => onChange({ accepted: e.target.value })}
                onBlur={() => onBlur('accepted')}
                aria-invalid={problems.accepted ? true : undefined}
                aria-describedby={errorId('accepted')}
                className="h-12 w-24 min-w-0 bg-transparent text-center font-semibold text-lg tabular-nums outline-none focus-visible:bg-muted"
              />
              <button
                type="button"
                aria-label={`One more ${one} ${verb}`}
                className={step}
                disabled={accepted !== null && accepted >= left}
                onClick={() => stepTo(Math.min(left, (accepted ?? 0) + 1000))}
              >
                <PlusIcon aria-hidden />
              </button>
            </div>
            <span aria-hidden className="text-muted-foreground text-sm">
              {unit(accepted ?? 0)}
            </span>
          </div>
        )}
        <FieldError id={`${id}-accepted-error`} message={problems.accepted} />
      </div>

      {!work && (
        <GoodsRejection
          id={id}
          unit={line.unit}
          value={value}
          problems={problems}
          onChange={onChange}
          onBlur={onBlur}
        />
      )}
    </li>
  )
}
