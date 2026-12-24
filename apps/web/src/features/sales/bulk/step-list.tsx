import { cn } from '@vento/ui/lib/utils'
import { CheckIcon } from 'lucide-react'

const STEPS = ['Describe', 'Preview', 'Create'] as const

/** Add units' three steps (board BulkCreateUnits): done ones ticked, the current one marked. */
export function StepList({ step }: { step: number }) {
  return (
    <ol aria-label="Steps" className="flex items-center gap-2 text-xs">
      {STEPS.map((label, i) => (
        <li
          key={label}
          aria-current={i === step ? 'step' : undefined}
          className={cn(
            'flex items-center gap-1.5 font-semibold',
            i === step ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'flex size-5 items-center justify-center rounded-full border text-[11px] tabular-nums',
              i < step && 'border-status-emerald bg-status-emerald text-primary-foreground',
              i === step && 'border-brand bg-selected text-selected-foreground',
            )}
          >
            {i < step ? <CheckIcon className="size-3" strokeWidth={3} /> : i + 1}
          </span>
          {label}
          {i < STEPS.length - 1 && <span aria-hidden className="ml-0.5 h-px w-5 bg-border" />}
        </li>
      ))}
    </ol>
  )
}
