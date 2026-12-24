import {
  CONTACT_ROLE_LABELS,
  type ContactRole,
  countryName,
  formatPhone,
  phoneKey,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'

// Contacts' words (Sales slice 2 plan §8, ux-writing). Kept apart from the components so tests
// read them, and the API's values never reach the screen as codes.

export const CONTACTS_COPY = {
  title: 'Contacts',
  description: 'Everyone your company deals with: buyers, vendors and contractors',
  search: 'Search names, phones or emails',
  empty: 'No contacts yet. Buyers and vendors you add appear here.',
  filteredEmpty: 'No contacts match these filters.',
  clearFilters: 'Clear filters',
  loadError: "Contacts couldn't load. Check your connection and try again.",
  contactLoadError: "This contact couldn't load. Check your connection and try again.",
} as const

export type RoleChip = 'all' | ContactRole

const PLURAL: Record<ContactRole, string> = {
  buyer: 'Buyers',
  vendor: 'Vendors',
  contractor: 'Contractors',
}

/** All, then a chip per role the viewer may see (vendors and contractors need Projects). */
export function roleChips(visible: readonly ContactRole[]): { value: RoleChip; label: string }[] {
  return [
    { value: 'all', label: 'All' },
    ...visible.map((role) => ({ value: role, label: PLURAL[role] })),
  ]
}

/** "Buyer · Vendor", in the order the API gives. */
export const rolesLine = (roles: readonly ContactRole[]): string =>
  roles.map((r) => CONTACT_ROLE_LABELS[r]).join(' · ')

/**
 * One format everywhere (UI review): "+234 803 000 4101" for a buyer's E.164 number and for a
 * vendor's Nigerian number typed locally ("0803 000 4101"); any other number as it was typed.
 */
export function phoneText(phone: string | null): string | null {
  if (!phone) return null
  if (phone.trim().startsWith('+')) return formatPhone(phone.replace(/[\s()-]/g, ''))
  const key = phoneKey(phone)
  return key && /^234\d{9,10}$/.test(key) ? formatPhone(`+${key}`) : phone
}

/** A WhatsApp chat link (no provider: the phone's own app), or null without a usable number. */
export function whatsappHref(phone: string | null): string | null {
  const key = phoneKey(phone)
  return key ? `https://wa.me/${key}` : null
}

export const telHref = (phone: string): string => `tel:${phone.replace(/[^\d+]/g, '')}`

/** "Manchester, United Kingdom", "United Kingdom", or null when we don't know. */
export function placeText(country: string | null, city: string | null): string | null {
  const name = country ? countryName(country) : null
  return [city, name].filter(Boolean).join(', ') || null
}

/** "Buyer since 12 Oct 2026"; mid-sentence (the header's facts), "buyer since 12 Oct 2026". */
export const buyerSinceText = (iso: string, at: 'start' | 'inline' = 'start'): string =>
  `${at === 'start' ? 'Buyer' : 'buyer'} since ${formatDate(iso)}`
