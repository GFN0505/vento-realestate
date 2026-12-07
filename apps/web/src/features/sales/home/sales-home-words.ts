import type { SalesHome } from '@vento/shared'
import { compactNaira } from '@/features/projects/costs/money-words'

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
