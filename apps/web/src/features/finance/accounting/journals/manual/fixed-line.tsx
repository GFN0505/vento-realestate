import { moneyText } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { LockIcon } from 'lucide-react'
import { ROW_GRID } from './journal-row'
import type { FixedLine, JournalLine } from './journal-values'

export const FIXED_NOTE = 'This line clears the money. Add where it belongs.'

/**
 * The clearing journal's fixed line (Finance slice 14 plan §7, decision 0095): the account it
 * clears, its side and amount, locked. A table row on computers, a card below, so it lines up
 * with the person's lines under it.
 */
export function FixedJournalLine({
  line,
  fixed,
  position,
  wide,
}: {
  line: JournalLine
  fixed: FixedLine
  position: number
  wide: boolean
}) {
  const money = moneyText(line.amount, fixed.currency)
  const naira = fixed.currency !== 'NGN' && fixed.ngn ? ` · ${moneyText(fixed.ngn, 'NGN')}` : ''
  const side = line.side === 'debit' ? 'Debit' : 'Credit'
  const label = `Line ${position}, fixed: ${side} ${fixed.account} ${money}`
  if (wide) {
    return (
      // biome-ignore lint/a11y/useSemanticElements: a grid row among the lines' own rows
      <div
        role="group"
        aria-label={label}
        className={cn(ROW_GRID, 'items-center bg-muted/40 py-2.5')}
      >
        <span className="text-right text-muted-foreground text-sm tabular-nums">{position}</span>
        <span className="flex min-w-0 flex-col">
          <span className="flex items-center gap-1.5 font-medium text-sm">
            <LockIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{fixed.account}</span>
          </span>
          <span className="text-muted-foreground text-xs">{FIXED_NOTE}</span>
        </span>
        <span className="pr-3 text-right font-medium text-sm tabular-nums">
          {line.side === 'debit' ? money : ''}
        </span>
        <span className="pr-3 text-right font-medium text-sm tabular-nums">
          {line.side === 'credit' ? money : ''}
        </span>
      </div>
    )
  }
  return (
    <section
      aria-label={label}
      className="flex flex-col gap-1 rounded-[10px] border border-dashed bg-muted/40 px-3.5 py-3"
    >
      <span className="flex items-center justify-between gap-3 text-sm">
        <span className="flex min-w-0 items-center gap-1.5 font-medium">
          <LockIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{fixed.account}</span>
        </span>
        <span className="shrink-0 font-medium tabular-nums">
          {side} {money}
          {naira}
        </span>
      </span>
      <span className="text-muted-foreground text-xs">{FIXED_NOTE}</span>
    </section>
  )
}
