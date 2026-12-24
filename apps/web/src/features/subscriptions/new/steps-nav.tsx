import { cn } from '@vento/ui/lib/utils'
import { CheckIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { STEP_LABELS, STEPS, type Step } from './sale-values'

/**
 * Unit · Buyer · Price · Plan · Review (board NewSubscription): done steps can be revisited, the
 * current one is marked for screen readers, later ones wait. Scrolls sideways on a narrow phone; a new step brings the sheet back to the top.
 */
export function StepsNav({ step, onStep }: { step: Step; onStep: (s: Step) => void }) {
  const at = STEPS.indexOf(step)
  const ref = useRef<HTMLElement>(null)
  const shown = useRef(step)
  // Every step starts at the top of the sheet, not where the last one was scrolled to.
  useEffect(() => {
    if (shown.current === step) return
    shown.current = step
    ref.current?.scrollIntoView({ block: 'start' })
  }, [step])
  return (
    <nav
      ref={ref}
      aria-label="Steps"
      className="-mx-5 overflow-x-auto px-5 [scrollbar-width:none] sm:-mx-6 sm:px-6"
    >
      <ol className="flex items-center gap-1">
        {STEPS.map((s, i) => {
          const done = i < at
          const current = i === at
          return (
            <li key={s} className="flex shrink-0 items-center gap-1">
              {i > 0 && <span aria-hidden className="h-px w-3 bg-border sm:w-5" />}
              <button
                type="button"
                disabled={!done}
                aria-current={current ? 'step' : undefined}
                onClick={() => onStep(s)}
                className={cn(
                  'inline-flex h-11 items-center gap-1.5 rounded-full px-2 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:h-8',
                  current && 'text-foreground',
                  done && 'text-muted-foreground hover:text-foreground',
                  !done && !current && 'text-muted-foreground/70',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'flex size-5 items-center justify-center rounded-full border text-[11px] tabular-nums',
                    current && 'border-brand bg-brand text-primary-foreground',
                    done && 'border-brand text-brand',
                  )}
                >
                  {done ? <CheckIcon className="size-3" /> : i + 1}
                </span>
                {STEP_LABELS[s]}
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
