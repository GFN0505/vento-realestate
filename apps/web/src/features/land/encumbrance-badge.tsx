import type { ParcelRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { encumbranceBadge } from './encumbrance-words'

/**
 * The list's Encumbrance cell (board LandTitle): rose "Court order" / "Caveat + 1", amber
 * "Mortgaged" when nothing blocks (the lender on hover, and in full on the phone cards), a muted
 * "None" otherwise.
 */
export function EncumbranceBadge({
  encumbrance,
  showNone = true,
  full = false,
  className,
}: {
  encumbrance: ParcelRow['encumbrance']
  /** Cards leave "None" out: they show only what needs attention. */
  showNone?: boolean
  /** Cards have room for "Mortgaged to Sterling Bank"; the table shows "Mortgaged". */
  full?: boolean
  className?: string
}) {
  const badge = encumbranceBadge(encumbrance)
  if (!badge) {
    return showNone ? <span className="text-muted-foreground text-xs">None</span> : null
  }
  return (
    <StatusBadge tone={badge.tone} className={cn('max-w-full', className)}>
      <span className="truncate" title={badge.label}>
        {full ? badge.label : badge.short}
      </span>
    </StatusBadge>
  )
}
