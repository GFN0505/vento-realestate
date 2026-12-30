import { cn } from '@vento/ui/lib/utils'
import { CheckIcon } from 'lucide-react'
import type { ReactNode } from 'react'

const ORDER_STEPS = [
  'Material request',
  'Purchase order',
  'Goods received',
  'Bill and pay',
] as const

/**
 * Where an order stands (boards POCreate, PODetail; ImportSteps' styling): Material request ✓ ·
 * Purchase order · Goods received · Bill and pay. `done` steps are ticked, `current` is the
 * brand step, the rest muted. Bill and pay is Finance's (later), so it never lights up here.
 * Phones show the circles, with "Step 2 of 4 · Purchase order" under them.
 */
export function ProcurementSteps({
  current,
  done,
  steps = ORDER_STEPS,
  renderLabel,
}: {
  current: number
  done: number
  /** Another flow's steps in the same look (a bill: Bill received · Matched · Approved). */
  steps?: readonly string[]
  /** A step's label as something to press (a bill's credit note opens its PDF). */
  renderLabel?: (label: string, index: number) => ReactNode
}) {
  const STEPS = steps
  const label = current < done ? null : STEPS[current]
  return (
    <div className="flex flex-col gap-2">
      <ol aria-label="Steps" className="flex items-center gap-1.5">
        {STEPS.map((label, i) => {
          const finished = i < done
          const now = i === current && !finished
          return (
            <li
              key={label}
              aria-current={now ? 'step' : undefined}
              className={cn('flex min-w-0 items-center gap-2', i < STEPS.length - 1 && 'flex-1')}
            >
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full border-[1.5px] font-bold text-xs',
                  finished
                    ? 'border-status-emerald bg-status-emerald text-primary-foreground'
                    : now
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-muted-foreground',
                )}
              >
                {finished ? <CheckIcon aria-hidden className="size-3.5" /> : i + 1}
                <span className="sr-only">{finished ? ' done' : now ? ' now' : ''}</span>
              </span>
              <span
                className={cn(
                  'whitespace-nowrap text-[13px]',
                  now ? 'font-semibold' : finished ? 'font-medium' : 'text-muted-foreground',
                  'max-sm:sr-only',
                )}
              >
                {renderLabel ? renderLabel(label, i) : label}
              </span>
              {i < STEPS.length - 1 && (
                <span
                  aria-hidden
                  className={cn(
                    'mx-1.5 h-0.5 min-w-3 flex-1',
                    finished ? 'bg-status-emerald' : 'bg-border',
                  )}
                />
              )}
            </li>
          )
        })}
      </ol>
      {/* Phones: the circles only, and the current step's name under them, never clipped. */}
      {label && (
        <p aria-hidden className="text-[13px] text-muted-foreground sm:hidden">
          Step {current + 1} of {STEPS.length} ·{' '}
          <span className="font-semibold text-foreground">{label}</span>
        </p>
      )}
    </div>
  )
}
