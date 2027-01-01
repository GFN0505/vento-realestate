import type { BalanceCheck } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { balanceChip, balanceDetail } from './statement-words'

/**
 * The balance check (plan §2 rule 13): an emerald "Agrees with the bank" or a rose "Differs by
 * ₦45,000.00", then what still explains it ("Statement to 31 Dec 2026 · 6 lines to match").
 * Without Accounting or the books started it says why in words, with no chip.
 */
export function BalanceCheckLine({
  check,
  periodTo,
  className,
}: {
  check: BalanceCheck
  periodTo: string
  className?: string
}) {
  const chip = balanceChip(check)
  // A span, so it sits inside a page header's description or a card's name line.
  return (
    <span
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground tabular-nums',
        className,
      )}
    >
      {chip && <StatusBadge tone={chip.tone}>{chip.text}</StatusBadge>}
      <span className="min-w-0 [overflow-wrap:anywhere]">{balanceDetail(check, periodTo)}</span>
    </span>
  )
}
