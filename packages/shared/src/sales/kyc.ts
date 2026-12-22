import { Decimal } from '../common/decimal'
import type { ContactKind } from '../contacts/catalog'

// Buyer KYC (Sales slice 2 plan §2, owner answer 12; MLPPA 2022 customer due diligence). Fixed
// values, labels and the pure rules the API and the KYC sheet share. ID numbers are encrypted at
// rest and never returned whole (decision 0041): only the last four characters travel.

/** Stored statuses; "Expired ID" is worked out on read, never stored. */
export const KYC_STATUSES = ['not_collected', 'pending', 'verified', 'flagged'] as const
export type KycStatus = (typeof KYC_STATUSES)[number]

export const KYC_STATUS_LABELS: Readonly<Record<KycStatus, string>> = {
  not_collected: 'Not collected',
  pending: 'Pending verification',
  verified: 'Verified',
  flagged: 'Flagged',
}

/** The Buyers list's KYC chip: the stored statuses plus an expired ID. */
export const KYC_FILTERS = [...KYC_STATUSES, 'expired'] as const
export type KycFilter = (typeof KYC_FILTERS)[number]

export const KYC_ID_TYPES = ['nin', 'passport', 'drivers_licence'] as const
export type KycIdType = (typeof KYC_ID_TYPES)[number]

export const KYC_ID_TYPE_LABELS: Readonly<Record<KycIdType, string>> = {
  nin: 'NIN',
  passport: 'Passport',
  drivers_licence: "Driver's licence",
}

export const KYC_SOURCES_OF_FUNDS = [
  'employment',
  'business',
  'savings_investments',
  'gift_inheritance',
  'sale_of_property',
  'other',
] as const
export type KycSourceOfFunds = (typeof KYC_SOURCES_OF_FUNDS)[number]

export const KYC_SOURCE_OF_FUNDS_LABELS: Readonly<Record<KycSourceOfFunds, string>> = {
  employment: 'Employment',
  business: 'Business',
  savings_investments: 'Savings or investments',
  gift_inheritance: 'Gift or inheritance',
  sale_of_property: 'Sale of property',
  other: 'Other',
}

export const KYC_DOCUMENT_KINDS = ['id_scan', 'cac_certificate'] as const
export type KycDocumentKind = (typeof KYC_DOCUMENT_KINDS)[number]

export const KYC_DOCUMENT_KIND_LABELS: Readonly<Record<KycDocumentKind, string>> = {
  id_scan: 'ID scan',
  cac_certificate: 'CAC certificate',
}

export const KYC_REVIEW_OUTCOMES = ['verified', 'flagged'] as const
export type KycReviewOutcome = (typeof KYC_REVIEW_OUTCOMES)[number]

export const KYC_DIRECTOR_NAME_MIN = 2
export const KYC_DIRECTOR_NAME_MAX = 120
export const KYC_OCCUPATION_MIN = 2
export const KYC_OCCUPATION_MAX = 80
export const KYC_NOTE_MIN = 3
export const KYC_NOTE_MAX = 500
/** Reviews the KYC card shows; the rest stay in the history. */
export const KYC_REVIEWS_SHOWN = 5

/** Spaces and dashes removed, then upper case: "a12 345-67" → "A1234567". */
export function normaliseIdNumber(raw: string): string {
  return raw.replace(/[\s-]/g, '').toUpperCase()
}

/**
 * What's wrong with an ID number for its type, or null. Messages describe the number, never
 * echo it (decision 0041): "NIN has 11 digits. This one has 9."
 */
export function validateIdNumber(type: KycIdType, raw: string): string | null {
  const n = normaliseIdNumber(raw)
  if (n === '') return 'Enter the ID number.'
  switch (type) {
    case 'nin':
      if (!/^\d+$/.test(n)) return 'A NIN has only digits.'
      return n.length === 11 ? null : `NIN has 11 digits. This one has ${n.length}.`
    case 'passport':
      return /^[A-Z0-9]{6,12}$/.test(n)
        ? null
        : 'Enter the passport number as printed, 6 to 12 letters and digits.'
    case 'drivers_licence':
      return /^[A-Z0-9]{5,20}$/.test(n)
        ? null
        : 'Enter the licence number as printed, 5 to 20 letters and digits.'
  }
}

/** The last four characters kept in the clear (decision 0041). */
export function idLast4(normalised: string): string {
  return normalised.slice(-4)
}

/** "•••••3921": always five dots, whatever the length, so the mask says nothing more. */
export function maskIdNumber(last4: string): string {
  return `•••••${last4}`
}

/** Passports and driver's licences expire; a NIN doesn't. */
export function idTypeExpires(type: KycIdType | null): boolean {
  return type === 'passport' || type === 'drivers_licence'
}

/** Whether the ID had expired by `today` (a Lagos calendar day); the expiry day still counts. */
export function idExpired(expiresOn: string | null, today: string): boolean {
  return expiresOn !== null && expiresOn < today
}

/** What `kycMissing` reads: the record as saved, with documents as yes or no. */
export type KycFacts = {
  kind: ContactKind
  directorName: string | null
  idType: KycIdType | null
  idIssuingCountry: string | null
  hasIdNumber: boolean
  idExpiresOn: string | null
  hasIdScan: boolean
  hasCacCertificate: boolean
  /** The contact's address: residential for a person, registered for a company. */
  address: string | null
  occupation: string | null
  pep: boolean | null
  /** The contact's RC number (companies). */
  rcNumber: string | null
}

/**
 * What's left before the record is complete, in the form's words. Complete moves it to Pending
 * verification; Verify refuses anything else. A company's subject is one director: their ID,
 * scan and PEP answer, plus the RC number and CAC certificate. The PEP answer is asked of the
 * director too, so every record past Not collected has one (the database checks it).
 */
export function kycMissing(k: KycFacts): string[] {
  const missing: string[] = []
  if (k.kind === 'company' && !k.directorName) missing.push("Director's full name")
  if (!k.idType) missing.push('ID type')
  if (!k.hasIdNumber) missing.push('ID number')
  if (k.idType === 'passport' && !k.idIssuingCountry) missing.push('Issuing country')
  if (idTypeExpires(k.idType) && !k.idExpiresOn) missing.push('ID expiry date')
  if (!k.hasIdScan) missing.push('Photo or scan of the ID')
  if (k.kind === 'individual') {
    if (!k.address) missing.push('Residential address')
    if (!k.occupation) missing.push('Occupation')
  } else {
    if (!k.rcNumber) missing.push('RC number')
    if (!k.hasCacCertificate) missing.push('CAC certificate')
  }
  if (k.pep === null) missing.push('PEP answer')
  return missing
}

/** The statutory rule `aml.source_of_funds_threshold`, as far as this rule needs it. */
export type SourceOfFundsRule = { value: string; verifiedAt: Date | string | null }

/**
 * Whether source of funds must be given before verifying (plan §2). Without a rule, or before
 * compliance has verified it, always ("asked on every sale"). With a verified rule, only for a
 * contract price at or above it; slice 2 has no contract price yet, so then never.
 */
export function sourceOfFundsRequired(
  rule: SourceOfFundsRule | null,
  contractPriceNgn: string | null,
): boolean {
  if (!rule || rule.verifiedAt === null) return true
  if (contractPriceNgn === null) return false
  return new Decimal(contractPriceNgn).gte(rule.value)
}
