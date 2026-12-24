import type { LandBlocker } from '@vento/shared'
import { formatDate, formatDayMonth } from '@vento/ui/lib/format'
import { andMoreText, encumbranceLabel } from '@/features/land/encumbrance-words'
import type { HomeQueueItem } from '@/features/shell/home-queue'

/*
 * Blocked parcels as the owner's and admins' *Needs attention* items (spec "Role homes", MD
 * queue): "Court order blocks sales on Plot 22, Folu Ayo" → Review.
 */

export type BlockerRow = HomeQueueItem & { parcelId: string }

/** "4 Nov" this year, "4 Nov 2025" before it. */
const when = (date: string, today: string) =>
  date.slice(0, 4) === today.slice(0, 4) ? formatDayMonth(date) : formatDate(date)

/** In the server's order (oldest block first), one per parcel. */
export function blockerRows(items: readonly LandBlocker[], today: string): BlockerRow[] {
  return items.map((item) => {
    // The case or caveat number, then any other claims on the parcel.
    const meta = [item.reference, item.others > 0 && andMoreText(item.others)]
      .filter(Boolean)
      .join(' · ')
    return {
      key: `blocker:${item.parcelId}`,
      parcelId: item.parcelId,
      title: `${encumbranceLabel(item.type)} blocks sales on ${item.parcelName}`,
      meta: meta || 'Active encumbrance',
      due: { text: `Since ${when(item.since, today)}`, tone: 'rose', badge: 'Blocker' },
      action: 'Review',
    }
  })
}
