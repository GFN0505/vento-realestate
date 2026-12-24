import {
  type ContactRole,
  hasHistory,
  type RegistrationSummary,
  registrationBodyName,
  VENDOR_TRADE_LABELS,
  type VendorRow,
  type VendorScorecard,
  type VendorTrade,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { compactNaira } from '@/features/projects/costs/money-words'
import type { VendorsSearch } from './vendors-search'

/** Vendors' words (spec UI copy, plan §9). "Vendor" covers contractors on buttons and toasts. */
export const VENDORS_COPY = {
  title: 'Vendors and contractors',
  addVendor: 'Add vendor',
  search: 'Search vendors',
  empty: 'No vendors yet. Add the suppliers and contractors you buy from.',
  filteredEmpty: 'No vendors match these filters.',
  archivedEmpty: 'No archived vendors.',
  loadError: "Vendors couldn't load. Check your connection and try again.",
  vendorLoadError: "This vendor couldn't load. Check your connection and try again.",
  clearFilters: 'Clear filters',
  notEnoughHistory: 'Not enough history',
  scoreNote: 'Scores show once a vendor has 3 purchase orders with deliveries on your projects.',
} as const

export type VendorsChip = 'all' | 'vendor' | 'contractor' | 'expiring' | 'expired' | 'archived'

export const VENDORS_CHIPS: readonly { value: VendorsChip; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'vendor', label: 'Vendors' },
  { value: 'contractor', label: 'Contractors' },
  { value: 'expiring', label: 'Expiring' },
  { value: 'expired', label: 'Expired' },
  { value: 'archived', label: 'Archived' },
]

/** The chip the address shows: one at a time. */
export function chipOf(search: VendorsSearch): VendorsChip {
  if (search.archived) return 'archived'
  return search.registration ?? search.role ?? 'all'
}

/** The address a chip asks for (page back to 1). */
export function searchForChip(chip: VendorsChip): Partial<VendorsSearch> {
  return {
    role: chip === 'vendor' || chip === 'contractor' ? chip : undefined,
    registration: chip === 'expiring' || chip === 'expired' ? chip : undefined,
    archived: chip === 'archived' ? true : undefined,
    page: undefined,
  }
}

/** "Cement and blocks, Steel". */
export const tradesLine = (trades: readonly VendorTrade[]) =>
  trades.map((t) => VENDOR_TRADE_LABELS[t]).join(', ')

/** "Vendor", "Contractor", or "Vendor + contractor" (short enough for a row). */
export function rolesLine(roles: readonly ContactRole[]): string {
  if (roles.includes('vendor') && roles.includes('contractor')) return 'Vendor + contractor'
  return roles.includes('contractor') ? 'Contractor' : 'Vendor'
}

export type RegistrationWords = {
  /** "COREN", or an Other body's own name. */
  body: string
  /** "Expires 31 Mar 2027", "Expires 12 Dec 2026" (amber), "Expired 1 Oct 2026" (rose). */
  when: string
  tone: 'amber' | 'rose' | null
}

export function registrationWords(r: RegistrationSummary): RegistrationWords {
  const date = formatDate(r.expiresOn)
  return {
    body: registrationBodyName(r.body, r.bodyOther),
    when: r.state === 'expired' ? `Expired ${date}` : `Expires ${date}`,
    tone: r.state === 'expired' ? 'rose' : r.state === 'expiring' ? 'amber' : null,
  }
}

/** The list's Status: the registration's state wins over Active; Archived over both. */
export function vendorStatus(row: Pick<VendorRow, 'registration' | 'archivedAt'>): {
  label: string
  tone: StatusTone
} {
  if (row.archivedAt) return { label: 'Archived', tone: 'slate' }
  if (row.registration?.state === 'expired') return { label: 'Expired', tone: 'rose' }
  if (row.registration?.state === 'expiring') return { label: 'Expiring', tone: 'amber' }
  return { label: 'Active', tone: 'emerald' }
}

/** "92%" from the API's "92.0". */
export const wholePercent = (pct: string) => `${Math.round(Number(pct))}%`

/** "+3%", "−2%", "0%": the list's short price measure. */
export function signedWholePercent(pct: string): string {
  const n = Math.round(Number(pct))
  if (n === 0) return '0%'
  return `${n < 0 ? '−' : '+'}${Math.abs(n)}%`
}

/** The list's Score: "On time 92% · Price +3% · Accepted 99%", or "Not enough history". */
export function scoreLine(s: VendorScorecard): string {
  if (!hasHistory(s)) return VENDORS_COPY.notEnoughHistory
  const parts = [
    s.onTimePercent !== null && `On time ${wholePercent(s.onTimePercent)}`,
    s.priceVsLibraryPercent !== null && `Price ${signedWholePercent(s.priceVsLibraryPercent)}`,
    s.acceptedPercent !== null && `Accepted ${wholePercent(s.acceptedPercent)}`,
  ].filter((p): p is string => typeof p === 'string')
  return parts.length > 0 ? parts.join(' · ') : basedOn(s.basedOn)
}

/** "Based on 4 POs". */
export const basedOn = (n: number) => `Based on ${n === 1 ? '1 PO' : `${n} POs`}`

/** Open POs: "2 · ₦31.4m", or null when there are none. */
export function openPosLine(open: VendorRow['openPos']): string | null {
  return open.count === 0 ? null : `${open.count} · ${compactNaira(open.total)}`
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Under the title, counting vendors (not registrations): "6 vendors · 2 with a registration
 * expiring in 30 days · 1 with one expired".
 */
export function pageLine(total: number, expiring: number, expired: number): string {
  const parts = [plural(total, 'vendor', 'vendors')]
  if (expiring > 0) parts.push(`${expiring} with a registration expiring in 30 days`)
  if (expired > 0) {
    parts.push(
      expiring > 0 ? `${expired} with one expired` : `${expired} with a registration expired`,
    )
  }
  return parts.join(' · ')
}

/**
 * The profile's banner for a registration that needs renewing: what and when, then the
 * consequence (purchasing refuses new POs to a vendor whose registration has expired).
 */
export function expiryBanner(
  r: RegistrationSummary,
  vendorName: string,
): { tone: 'amber' | 'rose'; title: string; body: string } | null {
  if (r.state === 'valid') return null
  const body = registrationBodyName(r.body, r.bodyOther)
  const date = formatDate(r.expiresOn)
  return r.state === 'expired'
    ? {
        tone: 'rose',
        title: `${body} registration expired on ${date}.`,
        body: `New purchase orders to ${vendorName} are refused until a renewed certificate is added.`,
      }
    : {
        tone: 'amber',
        title: `${body} registration expires on ${date}.`,
        body: 'Add the renewed certificate before then, or new purchase orders will be refused.',
      }
}
