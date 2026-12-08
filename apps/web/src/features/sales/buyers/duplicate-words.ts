import { CONTACT_ROLE_LABELS, type ContactMatch } from '@vento/shared'
import { formatDayMonth } from '@/lib/format'

// The duplicate panel's words (spec UI copy, board AddLead): what matched, whose it is, and
// what the person can do about it. A match the viewer can't open stays unnamed (security M2).

const KEY_WORDS = { phone: 'phone number', email: 'email', rc_number: 'RC number' } as const

/** "This phone number", "This phone number and email". */
function keys(m: ContactMatch): string {
  const words = m.matchedOn.map((k) => KEY_WORDS[k])
  return `This ${words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]}`
}

/** "(buyer since 12 Oct)", "(archived buyer)", "(vendor)". */
function who(m: ContactMatch): string {
  if (m.buyerSince && m.buyerArchived) return ' (archived buyer)'
  if (m.buyerSince) return ` (buyer since ${formatDayMonth(m.buyerSince)})`
  const roles = m.roles.map((r) => CONTACT_ROLE_LABELS[r].toLowerCase())
  return roles.length > 0 ? ` (${roles.join(' and ')})` : ''
}

/** "This phone number belongs to Chidi Eze (buyer since 12 Oct)." */
export function matchLine(m: ContactMatch): string {
  const verb = m.matchedOn.length > 1 ? 'belong' : 'belongs'
  if (!m.canOpen || !m.name) return `${keys(m)} ${verb} to another contact.`
  return `${keys(m)} ${verb} to ${m.name}${who(m)}.`
}

/** What the match offers: open an existing buyer, add the role to anyone else, or nothing. */
export function matchAction(m: ContactMatch): 'open' | 'use' | null {
  if (!m.canOpen || !m.id) return null
  return m.buyerSince ? 'open' : 'use'
}

/**
 * Create anyway is offered only when every match allows it (an RC number is unique) and the
 * override can name at least one of them (the API's rule).
 */
export function canCreateAnyway(matches: readonly ContactMatch[]): boolean {
  return matches.every((m) => m.canCreateAnyway) && matches.some((m) => m.id !== null)
}

/** Why there's no Create anyway, when there isn't. */
export function noCreateAnywayLine(matches: readonly ContactMatch[]): string | null {
  if (canCreateAnyway(matches)) return null
  if (matches.some((m) => !m.canCreateAnyway)) {
    return 'RC numbers are unique, so use the company that has it.'
  }
  return 'Ask your organization owner to check this contact before adding a new buyer.'
}

export const DUPLICATE_HINT = 'Pick one. Two records for one person split their history.'
