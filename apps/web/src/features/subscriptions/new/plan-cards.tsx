import { planPercentText, priceChangeWords, type SubscriptionDraft } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { FieldError } from '@vento/ui/ui/field'

type Plan = SubscriptionDraft['plans'][number]

/** The project's offered plans as cards: "24 months · +12%", "30% deposit · up to 24 months". */
export function PlanCards({
  plans,
  picked,
  onPick,
  error,
}: {
  plans: readonly Plan[]
  picked: string
  onPick: (plan: Plan) => void
  error?: string
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 font-medium text-sm">Plan</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {plans.map((p) => {
          const on = p.id === picked
          const change = priceChangeWords(p.priceChangePercent)
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={on}
              onClick={() => !on && onPick(p)}
              className={cn(
                'flex min-h-14 flex-col items-start gap-0.5 rounded-[10px] border bg-card px-3.5 py-2.5 text-left outline-hidden transition-colors hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring',
                on && 'border-selected-border bg-selected text-selected-foreground',
              )}
            >
              <span className="flex w-full items-center justify-between gap-2 font-semibold text-sm">
                {p.name}
                {change && (
                  <span
                    className={cn(
                      'font-medium text-xs',
                      on ? 'text-selected-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {change}
                  </span>
                )}
              </span>
              <span
                className={cn('text-xs', on ? 'text-selected-foreground' : 'text-muted-foreground')}
              >
                {planPercentText(p.depositMinPercent)} deposit
                {p.maxMonths > 0 ? ` · up to ${p.maxMonths} months` : ' · pay in full'}
              </span>
            </button>
          )
        })}
      </div>
      <FieldError>{error}</FieldError>
    </fieldset>
  )
}
