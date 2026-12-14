import type { SalesHome } from '@vento/shared'
import { compactNaira } from '@/features/projects/costs/money-words'
import type { HomeQueueItem } from '@/features/shell/home-queue'
import { daysAgoInLagos, formatDayMonth } from '@/lib/format'

/* Sales home copy (spec "Role homes", slice 1). */

/** "₦7.3bn at list prices", plus "· 3 without a price" when some have none. */
export function availableValueLine(units: SalesHome['unitsAvailable']): string {
  const priced = units.count - units.unpriced
  const value = priced > 0 ? `${compactNaira(units.value)} at list prices` : 'No prices yet'
  return units.unpriced > 0 && priced > 0 ? `${value} · ${units.unpriced} without a price` : value
}

/** "Victoria Gardens Phase 2 60 · Lekki Pearl 12": the projects with the most. */
export function byProjectLine(units: SalesHome['unitsAvailable']): string {
  return units.byProject.map((p) => `${p.name} ${p.count.toLocaleString('en-NG')}`).join(' · ')
}

type Row = SalesHome['availability'][number]

/** "6 reserved · 38 sold · 4 not released · 24 blocked": only what's there. */
export function availabilityLine(row: Row): string {
  const parts = [
    [row.reserved, 'reserved'],
    [row.sold, 'sold'],
    [row.notReleased, 'not released'],
    [row.blocked, 'blocked'],
  ] as const
  const shown = parts
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n.toLocaleString('en-NG')} ${label}`)
  return shown.length > 0 ? shown.join(' · ') : 'None reserved or sold yet'
}

export const SALES_HOME_COPY = {
  noUnits: 'No units yet',
  addUnits: 'Add units',
  availability: 'Availability',
  seeAll: 'See all in Units',
  loadError: "Availability couldn't load. Check your connection and try again.",
  empty: 'No units yet. Add a project’s units to see what’s available.',
} as const

// The Sales queue (spec "Role homes", item 4; slice 4 plan §7) ---------------------------------

type QueuedApplication = SalesHome['queue']['applications'][number]
export type ApplicationQueueRow = HomeQueueItem & { id: string }

/**
 * How long it has waited, in the queue's tone: new is slate, from 3 days amber, from 14 days
 * rose (DOMAIN: nothing is decided automatically, so a long wait stands out).
 */
function waited(days: number): HomeQueueItem['due'] {
  const text = days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`
  if (days >= 14) return { text, tone: 'rose', badge: 'Late' }
  if (days >= 3) return { text, tone: 'amber', badge: 'Waiting' }
  return { text, tone: 'slate', badge: 'New' }
}

/** "Application from Adaeze Okonkwo to review" · "Victoria Gardens Phase 2 · submitted 9 Dec" → Review. */
export function applicationQueueRows(
  items: readonly QueuedApplication[],
  now: Date = new Date(),
): ApplicationQueueRow[] {
  return items.map((a) => ({
    key: a.id,
    id: a.id,
    title: `Application from ${a.applicantName} to review`,
    meta: `${a.projectName} · submitted ${formatDayMonth(a.submittedAt)}`,
    due: waited(daysAgoInLagos(a.submittedAt, now)),
    action: 'Review',
  }))
}

export const SALES_QUEUE_COPY = {
  title: 'Your queue',
  oldestFirst: 'Oldest first',
  showAll: (n: number) => `Show all ${n.toLocaleString('en-NG')}`,
  empty: 'No applications to review.',
  loadError: "Your queue couldn't load. Check your connection and try again.",
} as const
