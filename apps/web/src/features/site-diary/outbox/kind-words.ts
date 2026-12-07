import type { KindCounts } from './outbox'

// What the outbox holds, in words (slice 4): diary entries and deliveries, counted apart, so
// the chip, the synced toast and the sign-out warning say what's waiting.

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** "2 entries", "1 delivery", "1 entry and 2 deliveries". */
export function kindsWords(counts: KindCounts): string {
  const parts = []
  if (counts.diary > 0 || counts.goods === 0) parts.push(counted(counts.diary, 'entry', 'entries'))
  if (counts.goods > 0) parts.push(counted(counts.goods, 'delivery', 'deliveries'))
  return parts.join(' and ')
}

/** "hasn't" or "haven't", agreeing with kindsWords. */
export const hasOrHave = (counts: KindCounts) =>
  counts.diary + counts.goods === 1 ? "hasn't" : "haven't"
