import {
  KYC_ID_TYPE_LABELS,
  KYC_SOURCE_OF_FUNDS_LABELS,
  KYC_STATUS_LABELS,
  type KycDetail,
  type KycStatus,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'

// KYC's words (Sales slice 2 plan §8, spec UI copy). An ID number is only ever its mask here;
// nothing in this file can show more (decision 0041).

export const KYC_COPY = {
  title: 'KYC',
  // The Act is named in the help article, not on the sheet (UI review).
  privacy: 'The law asks us to keep these details. Only people who handle KYC can see them.',
  backToPending: 'Changing verified details sends KYC back for verification.',
  sourceAsked: 'We ask every buyer for now.',
  pepPerson: 'Is the buyer, or a close relative or associate, in public office?',
  pepDirector: 'Is the director, or a close relative or associate, in public office?',
  noOtherVerifier: 'No one else could verify',
  notCollected: 'No KYC details yet. Add them before the buyer signs.',
  loadError: "KYC couldn't load. Check your connection and try again.",
} as const

export type KycBadge = { label: string; tone: StatusTone; outline: boolean }

const TONES: Record<KycStatus, StatusTone> = {
  not_collected: 'slate',
  pending: 'amber',
  verified: 'emerald',
  flagged: 'rose',
}

/**
 * The status badge (DESIGN-NOTES): Not collected slate, Pending verification amber, Verified
 * emerald, Flagged rose, and an expired ID as a rose outline over whatever was decided.
 */
export function kycBadge(status: KycStatus, idExpired: boolean): KycBadge {
  if (idExpired && status !== 'not_collected') {
    return { label: 'Expired ID', tone: 'rose', outline: true }
  }
  return { label: KYC_STATUS_LABELS[status], tone: TONES[status], outline: false }
}

/** The outline look for an expired ID's badge: the rose border and words, no fill. */
export const OUTLINE_BADGE = 'bg-transparent'

type IdFacts = Pick<KycDetail, 'idType' | 'idMasked' | 'idExpiresOn' | 'idExpired'>

/** "Passport •••••3921 · expires 3 Mar 2030", "NIN •••••3921"; null before an ID is saved. */
export function idLine(k: IdFacts): string | null {
  if (!k.idType || !k.idMasked) return null
  const id = `${KYC_ID_TYPE_LABELS[k.idType]} ${k.idMasked}`
  if (!k.idExpiresOn) return id
  return `${id} · ${k.idExpired ? 'expired' : 'expires'} ${formatDate(k.idExpiresOn)}`
}

/** "Verified by Ngozi Adeyemi, 12 Nov 2026" or "Flagged by …"; null until someone decides. */
export function decisionLine(decision: KycDetail['decision']): string | null {
  if (!decision) return null
  const verb = decision.outcome === 'verified' ? 'Verified' : 'Flagged'
  return `${verb} by ${decision.by.name}, ${formatDate(decision.at)}`
}

/**
 * Why the person who entered the details verified them: said in full where the card has room,
 * so nobody reads it as a skipped check.
 */
export const NO_OTHER_VERIFIER_LINE =
  'No one else could verify, so the person who entered the details did.'

export function sourceText(k: Pick<KycDetail, 'sourceOfFunds' | 'sourceOfFundsNote'>) {
  if (!k.sourceOfFunds) return null
  const label = KYC_SOURCE_OF_FUNDS_LABELS[k.sourceOfFunds]
  return k.sourceOfFunds === 'other' && k.sourceOfFundsNote
    ? `${label}: ${k.sourceOfFundsNote}`
    : label
}

export function pepText(pep: boolean | null): string | null {
  return pep === null ? null : pep ? 'Yes' : 'No'
}

/** "Still needed: ID scan, Occupation". */
export const missingLine = (missing: readonly string[]): string =>
  `Still needed: ${missing.join(', ')}`

/** "Chidi Eze's KYC is verified" (the spec's toasts). */
export const decidedToast = (name: string, outcome: 'verified' | 'flagged'): string =>
  `${name}'s KYC is ${outcome}`

/** After Save KYC: where the record stands now, in a few words. */
export function savedToast(k: Pick<KycDetail, 'status' | 'missing'>): string {
  if (k.status === 'flagged') return 'KYC saved · still flagged'
  if (k.status === 'pending') return 'KYC saved · ready to verify'
  const n = k.missing.length
  return n === 0 ? 'KYC saved' : `KYC saved · ${n} ${n === 1 ? 'detail' : 'details'} to add`
}
