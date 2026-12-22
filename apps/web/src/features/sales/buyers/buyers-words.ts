import { CONTACT_SEGMENT_LABELS, CONTACT_SEGMENTS, type ContactSegment } from '@vento/shared'
import type { BuyersSearch } from './buyers-search'

// The Buyers list's words (Sales slice 2 plan §8, spec UI copy).

export const BUYERS_COPY = {
  title: 'Buyers',
  addBuyer: 'Add buyer',
  search: 'Search names, phones or emails',
  empty: 'No buyers yet. Add the people and companies who buy your units.',
  filteredEmpty: 'No buyers match these filters.',
  archivedEmpty: 'No archived buyers.',
  clearFilters: 'Clear filters',
  loadError: "Buyers couldn't load. Check your connection and try again.",
} as const

export type KycChip = 'all' | NonNullable<BuyersSearch['kyc']>

export const KYC_CHIPS: readonly { value: KycChip; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'not_collected', label: 'Not collected' },
  { value: 'pending', label: 'Pending verification' },
  { value: 'verified', label: 'Verified' },
  { value: 'flagged', label: 'Flagged' },
  { value: 'expired', label: 'Expired ID' },
]

export const SEGMENT_OPTIONS: readonly { value: ContactSegment; label: string }[] =
  CONTACT_SEGMENTS.map((s) => ({ value: s, label: CONTACT_SEGMENT_LABELS[s] }))

type Counts = { notCollected: number; pending: number; verified: number; flagged: number }

/** "6 buyers · 1 pending verification · 1 flagged", from the counts over live buyers. */
export function buyersLine(counts: Counts | null, total: number, filtered: boolean): string | null {
  if (!counts) return filtered ? null : `${total} ${total === 1 ? 'buyer' : 'buyers'}`
  const all = counts.notCollected + counts.pending + counts.verified + counts.flagged
  const parts = [`${all} ${all === 1 ? 'buyer' : 'buyers'}`]
  if (counts.pending > 0) parts.push(`${counts.pending} pending verification`)
  if (counts.flagged > 0) parts.push(`${counts.flagged} flagged`)
  if (counts.notCollected > 0) parts.push(`${counts.notCollected} without KYC`)
  return parts.join(' · ')
}
