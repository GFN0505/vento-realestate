import {
  APPLICATION_DECLINE_REASON_LABELS,
  APPLICATION_ERASE_AFTER_DAYS,
  APPLICATION_ERASED_REASON_LABELS,
  type ApplicationDetail,
  type ApplicationMatch,
  CONTACT_ROLE_LABELS,
  type KycStatus,
} from '@vento/shared'
import { formatDate, formatDayMonth } from '@vento/ui/lib/format'

// The application review's words (Sales spec UI copy "Application review", slice 4 plan §8).
// An ID number is only ever its mask here (decision 0041).

export const REVIEW_COPY = {
  back: 'Applications',
  accept: 'Accept',
  acceptAnyway: 'Accept anyway',
  decline: 'Decline',
  declineTitle: 'Why are you declining?',
  declineConfirm: 'Decline application',
  declineNote: 'Note',
  declineNoteOptional: 'Note (optional)',
  declineNoteHint: 'Only your team sees this.',
  askedToStop:
    'Their details, ID number and files are erased now. The application number, dates and reason stay.',
  notTold: "They aren't told. You can send them a new form later.",
  notToldErase: "They aren't told.",
  declineErase: 'Decline and erase details',
  kycHidden: 'Ask someone who handles KYC to see the ID.',
  scanHint: 'Downloads to this device. It isn’t opened in the browser until it’s been checked.',
  openBuyer: 'Open buyer',
  startSubscription: 'Start subscription',
  notFound:
    'This application doesn’t exist, or it isn’t in the companies and projects you can see.',
  loadError: "This application couldn't load. Check your connection and try again.",
  refresh: 'Refresh',
  waiting: 'Not filled in yet.',
  why: 'Why?',
  whyHint: 'A different person or company? Say how. It’s kept in the audit trail.',
  dontAccept: "Don't accept anyway",
  pickOne: 'Pick one. Two records for one person split their history.',
  rcUnique: 'RC numbers are unique, so use the company that has it.',
  idTaken: 'An ID can only belong to one buyer, so use them or decline.',
  jointNote: 'For information only. Never a buyer or KYC.',
  zoneNeeded: 'Choose their time zone',
  newMatch: 'Someone new matches. Check them, then Accept anyway.',
  offline: "You're offline. Accept works again once you're back online.",
  singleMatch: 'Same person? Use them so their history stays in one place.',
  scanMoved: 'The ID scan is now on their KYC.',
} as const

/** "Sent by Grace Umeh on 2 Dec 2026 · expires 16 Dec 2026", by status. */
export function sentLine(a: ApplicationDetail): string {
  const sent = `Sent by ${a.sentByName} on ${formatDate(a.sentAt)}`
  if (a.status === 'sent') return `${sent} · expires ${formatDate(a.expiresAt)}`
  if (a.status === 'expired') return `${sent} · expired ${formatDate(a.expiresAt)}`
  return sent
}

/** What the page says once the application is decided or ended, or null while it waits. */
export function outcomeLine(a: ApplicationDetail): string | null {
  if (a.status === 'declined' && a.decision) {
    const reason = a.decision.reason ? APPLICATION_DECLINE_REASON_LABELS[a.decision.reason] : null
    const by = `Declined by ${a.decision.byName} on ${formatDate(a.decision.at)}`
    return reason ? `${by} · ${reason}` : by
  }
  if (a.status === 'accepted' && a.decision) {
    return `Accepted by ${a.decision.byName} on ${formatDate(a.decision.at)}`
  }
  if (a.status === 'withdrawn' && a.withdrawn) {
    if (a.withdrawn.reason === 'replaced' && a.replacedBy) {
      return `Replaced by ${a.replacedBy.number} on ${formatDate(a.withdrawn.at)}`
    }
    if (a.withdrawn.reason === 'locked') {
      return `Locked on ${formatDate(a.withdrawn.at)} after too many refused tries`
    }
    const by = a.withdrawn.byName ? ` by ${a.withdrawn.byName}` : ''
    return `Withdrawn${by} on ${formatDate(a.withdrawn.at)}`
  }
  return null
}

/**
 * Why there's nothing to read: erased (with why), or a submission nobody reviewed in time, which
 * can no longer be accepted or declined.
 */
export function erasedLine(a: ApplicationDetail): string | null {
  if (!a.erasedAt || !a.erasedReason) return null
  if (a.status === 'submitted') {
    return `Nobody reviewed this application within ${APPLICATION_ERASE_AFTER_DAYS} days, so its details were erased. Send them a new form.`
  }
  return `Details erased ${formatDate(a.erasedAt)} · ${APPLICATION_ERASED_REASON_LABELS[a.erasedReason]}`
}

const KEY_WORDS = {
  phone: 'phone number',
  email: 'email',
  rc_number: 'RC number',
  id: 'ID',
} as const

function keys(m: ApplicationMatch): string {
  const words = m.matchedOn.filter((k) => k !== 'id').map((k) => KEY_WORDS[k])
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : `${words[0]}`
}

/** "(buyer since 12 Oct)", "(archived buyer)", "(vendor)". */
function who(m: ApplicationMatch): string {
  if (m.buyerSince && m.buyerArchived) return ' (archived buyer)'
  if (m.buyerSince) return ` (buyer since ${formatDayMonth(m.buyerSince)})`
  const roles = m.roles.map((r) => CONTACT_ROLE_LABELS[r].toLowerCase())
  return roles.length > 0 ? ` (${roles.join(' and ')})` : ''
}

/**
 * "This ID is already on Chidi Eze's KYC." / "This phone number belongs to Chidi Eze (buyer since
 * 12 Oct)." A match the viewer can't open is never named (security M2).
 */
export function matchLine(m: ApplicationMatch): string {
  const named = m.canOpen && m.name ? m.name : null
  const others = m.matchedOn.filter((k) => k !== 'id')
  if (m.matchedOn.includes('id')) {
    const id = named
      ? `This ID is already on ${named}'s KYC.`
      : 'This ID is already on another buyer’s KYC.'
    if (others.length === 0) return id
    return `${id} Their ${keys(m)} ${others.length > 1 ? 'match' : 'matches'} too.`
  }
  const verb = others.length > 1 ? 'belong' : 'belongs'
  if (!named) return `This ${keys(m)} ${verb} to another contact.`
  return `This ${keys(m)} ${verb} to ${named}${who(m)}.`
}

/** A new buyer is allowed when every match allows it: an ID or RC number belongs to one only. */
export function newBuyerAllowed(matches: readonly ApplicationMatch[]): boolean {
  return matches.every((m) => m.canCreateAnyway)
}

/** Why there's no Accept anyway, when there isn't. */
export function noNewBuyerLine(matches: readonly ApplicationMatch[]): string | null {
  if (newBuyerAllowed(matches)) return null
  return matches.some((m) => m.matchedOn.includes('id') && !m.canCreateAnyway)
    ? REVIEW_COPY.idTaken
    : REVIEW_COPY.rcUnique
}

/** "Adaeze Okonkwo is a buyer. KYC is waiting for verification." (the done panel). */
export function doneLine(name: string, kyc: KycStatus | null): string {
  const buyer = `${name} is a buyer.`
  if (kyc === 'pending') return `${buyer} KYC is waiting for verification.`
  if (kyc === 'verified') return `${buyer} KYC is verified.`
  if (kyc === 'flagged') return `${buyer} KYC is flagged.`
  if (kyc === 'not_collected') return `${buyer} KYC still needs details.`
  return buyer
}

/** The done panel's toast. */
export const declinedToast = (number: string) => `${number} declined`
