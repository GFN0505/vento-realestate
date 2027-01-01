import { cn } from '@vento/ui/lib/utils'
import type { UnmatchedSearch } from './unmatched-search'
import { UNMATCHED_COPY } from './unmatched-words'

const tab =
  'inline-flex min-h-11 items-center border-b-2 px-1 font-semibold text-sm outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-9'

/**
 * Paystack · Bank statements (plan §7): where the money came from, shown only when both are on.
 * Links in the page's own address, the way Finance's tabs are (aria-current).
 */
export function UnmatchedSources({
  source,
  onSource,
}: {
  source: 'paystack' | 'statement'
  onSource: (source: UnmatchedSearch['source']) => void
}) {
  const items = [
    { value: 'paystack', label: UNMATCHED_COPY.paystack },
    { value: 'statement', label: UNMATCHED_COPY.statements },
  ] as const
  return (
    <nav aria-label={UNMATCHED_COPY.sourceLabel} className="flex gap-5 border-b">
      {items.map((i) => (
        <button
          key={i.value}
          type="button"
          aria-current={source === i.value ? 'page' : undefined}
          onClick={() => onSource(i.value === 'statement' ? 'statement' : undefined)}
          className={cn(
            tab,
            source === i.value
              ? 'border-brand text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {i.label}
        </button>
      ))}
    </nav>
  )
}
