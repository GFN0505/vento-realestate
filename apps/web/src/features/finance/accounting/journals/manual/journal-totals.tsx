import { ENTRY_BALANCED, moneyText, notBalancedMessage } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import type { SendBlock, Totals } from './journal-balance'
import { balanceAnnouncement, totalsText } from './journal-words'

export const TOTALS_ID = 'journal-totals'
export const BLOCK_ID = 'journal-send-block'
export const DIFF_ID = 'journal-differs'

/**
 * The foot's balance (plan §7): "Debits ₦1,250,000.00 · Credits ₦1,250,000.00" with *Balanced*,
 * or "Debits and credits differ by ₦50,000.00." in amber, changing as amounts are typed. A screen
 * reader hears it once typing pauses, not on every key.
 */
export function JournalTotals({ totals, block }: { totals: Totals; block: SendBlock | null }) {
  const heard = useDebouncedValue(
    balanceAnnouncement(totals.debits, totals.credits, totals.difference),
    900,
  )
  const differs = totals.difference !== '0.00'
  return (
    <div id={TOTALS_ID} className="flex flex-col gap-1">
      <p className="sr-only" aria-live="polite" aria-atomic>
        {heard}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium text-sm tabular-nums">
          {totalsText(totals.debits, totals.credits)}
        </span>
        {totals.balanced ? (
          <StatusBadge tone="emerald">{ENTRY_BALANCED}</StatusBadge>
        ) : differs ? (
          <span id={DIFF_ID} className="font-medium text-[13px] text-status-amber-fg tabular-nums">
            {notBalancedMessage(moneyText(totals.difference, 'NGN'))}
          </span>
        ) : null}
      </div>
      {/* Why Send is off, linked from it; the balance above already says an unbalanced one. */}
      <p id={BLOCK_ID} className="min-h-5 text-muted-foreground text-xs">
        {block && block.kind !== 'unbalanced' ? block.message : null}
      </p>
    </div>
  )
}
