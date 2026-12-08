import {
  idTypeExpires,
  type KycDetail,
  type KycIdType,
  type KycSourceOfFunds,
  type SaveKycInput,
  saveKycInput,
  validateIdNumber,
} from '@vento/shared'

/**
 * The KYC sheet's fields as typed. The ID number is not here: it lives only in its input while
 * being typed and is read once, at save (decision 0041). The sheet knows only whether one was typed.
 */
export type KycFields = {
  directorName: string
  idType: KycIdType | ''
  idIssuingCountry: string
  idExpiresOn: string
  address: string
  occupation: string
  sourceOfFunds: KycSourceOfFunds | ''
  sourceOfFundsNote: string
  pep: boolean | null
  pepNote: string
}

export type KycField = keyof KycFields | 'idNumber' | 'idScan' | 'cac'
export type KycProblems = Partial<Record<KycField, string>>

/** The order fields sit in on the sheet: the first problem in it gets focus. */
export const KYC_FIELD_ORDER: readonly KycField[] = [
  'directorName',
  'idType',
  'idNumber',
  'idIssuingCountry',
  'idExpiresOn',
  'idScan',
  'cac',
  'address',
  'occupation',
  'sourceOfFunds',
  'sourceOfFundsNote',
  'pep',
  'pepNote',
]

export function kycFields(k: KycDetail): KycFields {
  return {
    directorName: k.directorName ?? '',
    idType: k.idType ?? '',
    idIssuingCountry: k.idIssuingCountry ?? '',
    idExpiresOn: k.idExpiresOn ?? '',
    address: k.address ?? '',
    occupation: k.occupation ?? '',
    sourceOfFunds: k.sourceOfFunds ?? '',
    sourceOfFundsNote: k.sourceOfFundsNote ?? '',
    pep: k.pep,
    pepNote: k.pepNote ?? '',
  }
}

/**
 * A saved number means nothing for another type or issuing country, so changing either asks for
 * it again (the API's `id_number_needed`: the hash can't be redone without the number).
 */
export const needsNewNumber = (initial: KycFields, f: KycFields, saved: boolean): boolean =>
  saved && (f.idType !== initial.idType || f.idIssuingCountry !== initial.idIssuingCountry)

/** What the ID number says about itself, or null: never the number (decision 0041). */
export function idNumberProblem(type: KycIdType | '', typed: string): string | null {
  if (!type) return typed.trim() ? 'Choose the ID type first' : null
  return typed.trim() ? validateIdNumber(type, typed) : null
}

type Issues = { issues: readonly { path: readonly PropertyKey[]; message: string }[] }

function problemsOf(error: Issues): KycProblems {
  const problems: KycProblems = {}
  for (const issue of error.issues) {
    const head = issue.path[0]
    const key = (
      head === 'idScanFileId' ? 'idScan' : head === 'cacFileId' ? 'cac' : head
    ) as KycField
    if (KYC_FIELD_ORDER.includes(key) && !problems[key]) problems[key] = issue.message
  }
  return problems
}

type Checked = { ok: true; input: SaveKycInput } | { ok: false; problems: KycProblems }

type Extras = {
  /** The number as typed, only when typed or replaced; read from its input at save. */
  idNumber: string | null
  idScanFileId: string | null
  cacFileId: string | null
}

/**
 * Save KYC: only what changed since the sheet opened, against the version it read. A blank
 * optional field clears it. Changing the ID type sends its country and expiry with it, and asks
 * for the number again.
 */
export function saveValues(
  initial: KycFields,
  f: KycFields,
  k: Pick<KycDetail, 'contactId' | 'version' | 'idMasked'>,
  extras: Extras,
): Checked {
  const input: SaveKycInput = { contactId: k.contactId, expectedVersion: k.version }
  const changed = (key: keyof KycFields) => initial[key] !== f[key]
  const problems: KycProblems = {}
  const typeChanged = changed('idType')
  if (changed('directorName')) input.directorName = f.directorName
  if (typeChanged && f.idType) input.idType = f.idType
  if (extras.idNumber?.trim()) {
    const problem = idNumberProblem(f.idType, extras.idNumber)
    if (problem) problems.idNumber = problem
    else input.idNumber = extras.idNumber
  } else if (needsNewNumber(initial, f, k.idMasked !== null)) {
    problems.idNumber = 'Type the ID number again for the new ID'
  }
  const passport = f.idType === 'passport'
  if (typeChanged || changed('idIssuingCountry')) {
    input.idIssuingCountry = passport ? f.idIssuingCountry || null : null
  }
  if (typeChanged || changed('idExpiresOn')) {
    input.idExpiresOn = idTypeExpires(f.idType || null) ? f.idExpiresOn || null : null
  }
  if (extras.idScanFileId) input.idScanFileId = extras.idScanFileId
  if (extras.cacFileId) input.cacFileId = extras.cacFileId
  if (changed('address')) input.address = f.address
  if (changed('occupation')) input.occupation = f.occupation
  if (changed('sourceOfFunds') || changed('sourceOfFundsNote')) {
    input.sourceOfFunds = f.sourceOfFunds || null
    input.sourceOfFundsNote = f.sourceOfFunds === 'other' ? f.sourceOfFundsNote : null
  }
  if (changed('pep') || changed('pepNote')) {
    if (f.pep !== null) input.pep = f.pep
    input.pepNote = f.pep ? f.pepNote : null
  }
  const parsed = saveKycInput.safeParse(input)
  const all = { ...(parsed.success ? {} : problemsOf(parsed.error)), ...problems }
  if (passport && !f.idIssuingCountry && (typeChanged || changed('idIssuingCountry'))) {
    all.idIssuingCountry ??= 'Choose the country that issued the passport'
  }
  return Object.keys(all).length === 0 ? { ok: true, input } : { ok: false, problems: all }
}

/** Whether anything would be sent: a typed number and new files count. */
export function hasChanges(initial: KycFields, f: KycFields, extras: Extras): boolean {
  return (
    JSON.stringify(initial) !== JSON.stringify(f) ||
    Boolean(extras.idNumber?.trim() || extras.idScanFileId || extras.cacFileId)
  )
}
