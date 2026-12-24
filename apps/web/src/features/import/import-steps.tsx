import { cn } from '@vento/ui/lib/utils'
import { CheckIcon } from 'lucide-react'

type Step = { key: string; label: string }

/**
 * The import's steps (ImportSteps, board ImportWizard): done steps ticked, the current one in the
 * brand colour. Phones compress it to "Step 3 of 5 · Preview & fix".
 */
export function ImportSteps({ steps, current }: { steps: readonly Step[]; current: string }) {
  const at = Math.max(
    0,
    steps.findIndex((s) => s.key === current),
  )
  return (
    <nav aria-label="Import steps">
      <p className="text-muted-foreground text-sm sm:hidden">
        Step {at + 1} of {steps.length} ·{' '}
        <span className="font-semibold text-foreground">{steps[at]?.label}</span>
      </p>
      <ol className="flex items-center gap-2 max-sm:hidden">
        {steps.map((s, i) => (
          <li
            key={s.key}
            aria-current={i === at ? 'step' : undefined}
            className="flex items-center gap-2 text-sm"
          >
            <span
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full border font-semibold text-xs tabular-nums',
                i < at && 'border-primary bg-primary text-primary-foreground',
                i === at && 'border-brand text-foreground',
                i > at && 'text-muted-foreground',
              )}
            >
              {i < at ? <CheckIcon aria-hidden className="size-3.5" /> : i + 1}
              {i < at && <span className="sr-only">done</span>}
            </span>
            <span className={cn(i === at ? 'font-semibold' : 'text-muted-foreground')}>
              {s.label}
            </span>
            {i < steps.length - 1 && <span aria-hidden className="h-px w-6 bg-border" />}
          </li>
        ))}
      </ol>
    </nav>
  )
}
