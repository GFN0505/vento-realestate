import type { RegisterRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { EllipsisIcon } from 'lucide-react'
import { focusAfterFix } from '@/features/import/fix-focus'
import type { RegisterFixes } from './use-register-fixes'

const linkButton =
  'inline-flex min-h-8 items-center rounded-sm font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11'

/**
 * The preview's buyer (plan §6): the name and how to reach them, and when a contact already in
 * Vento Real Estate has the same phone or email, "Matches Chidi Eze · same phone" with ⋯ **Not
 * the same person** (a new buyer instead). Set aside, **Use the match** brings it back. Unsold
 * rows have no buyer.
 */
export function BuyerCell({
  row,
  fixes,
  className,
}: {
  row: RegisterRow
  fixes?: RegisterFixes
  className?: string
}) {
  const b = row.buyer
  if (!row.sold || !b) return <span className="text-muted-foreground">Unsold</span>
  const busy = fixes?.pending.has(row.rowNumber) ?? false
  const skipped = row.status === 'skipped'
  // A buyer refused for flagged KYC: the row's error says so; a "Matches" chip would read as fine.
  const refused = row.problems.some((p) => p.code === 'buyer_kyc_flagged')

  async function fix(kind: 'newBuyer' | 'useMatch', next: string) {
    if (!fixes || busy) return
    const origin = document.activeElement
    if (await fixes.fixRow(row, { kind })) {
      await focusAfterFix({ row: row.rowNumber, origin, prefer: next })
    }
  }

  const reach = [b.phone, b.email].filter(Boolean).join(' · ')
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className="font-medium">{b.name ?? '—'}</span>
      {reach && <span className="truncate text-muted-foreground text-xs">{reach}</span>}
      {b.match && !refused && (
        <span className="flex min-w-0 items-center gap-1">
          <StatusBadge tone="blue" className="min-w-0 truncate">
            Matches {b.match.name} · same {b.match.via}
          </StatusBadge>
          {fixes && !skipped && (
            <DropdownMenu>
              <DropdownMenuTrigger
                data-fix="Buyer options"
                aria-label={`Buyer options, row ${row.rowNumber}`}
                aria-disabled={busy || undefined}
                className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground outline-hidden hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/30 max-md:size-11"
              >
                <EllipsisIcon aria-hidden className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem
                  className="max-md:min-h-11"
                  onSelect={() => void fix('newBuyer', 'Use the match')}
                >
                  Not the same person
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </span>
      )}
      {b.matchSetAside && (
        <span className="flex flex-wrap items-center gap-x-2 text-xs">
          <span className="text-muted-foreground">New buyer, not the matching contact</span>
          {fixes && !skipped && (
            <button
              type="button"
              data-fix="Use the match"
              aria-label={`Use the match, row ${row.rowNumber}`}
              aria-disabled={busy || undefined}
              onClick={() => void fix('useMatch', 'Buyer options')}
              className={linkButton}
            >
              Use the match
            </button>
          )}
        </span>
      )}
    </div>
  )
}
