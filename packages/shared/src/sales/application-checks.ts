import {
  CONTACT_ADDRESS_MAX,
  CONTACT_CODE_MAX,
  CONTACT_EMAIL_MAX,
  CONTACT_NAME_MAX,
} from '../contacts/catalog'
import { E164_PATTERN } from '../contacts/phone'
import {
  type ApplicationQuestions,
  HEARD_FROM_SOURCES,
  idExpiredMessage,
  PREFERRED_CONTACT_METHODS,
} from './applications'
import {
  idExpired,
  KYC_ID_TYPES,
  KYC_NOTE_MAX,
  KYC_NOTE_MIN,
  KYC_OCCUPATION_MAX,
  KYC_SOURCES_OF_FUNDS,
  type KycIdType,
  validateIdNumber,
} from './kyc'

// The public application form's field checks (design application-form.md §2 "Validation and
// errors"). Pure and zod-free: the page's script (`apply.js`, decision 0046) runs these on blur and
// on Next, and the server runs the same ones before its schema (applicationSubmissionFor), so the
// words a person sees are the same with or without JavaScript. Messages say what's needed and never
// repeat an ID number. The server's schema stays the backstop (hidden characters, the country list).

/** The form's flat fields as the browser sends them: absent or text. */
export type ApplicationValues = Readonly<Partial<Record<string, string>>>

export type ApplicationCheckRules = {
  questions: ApplicationQuestions
  /** Whether source of funds must be given for the interest chosen (applicationSofRequired). */
  sourceOfFundsRequired: boolean
  /** Lagos today, YYYY-MM-DD: an ID that expired before it is refused. */
  today: string
}

/** Every fixed message, in the design's words. */
export const APPLICATION_FIELD_MESSAGES = {
  kind: 'Choose how you’re applying',
  name: 'Enter your full name',
  companyName: 'Enter the company name',
  directorName: "Enter the director's full name",
  rcNumber: 'Enter the RC number',
  phone: 'Enter your phone number',
  phoneInvalid: 'Check the phone number. Type it like 803 123 4567.',
  email: 'Enter an email address like name@example.com',
  country: 'Choose your country',
  address: 'Enter your home address',
  companyAddress: 'Enter the company address',
  idType: 'Choose the ID you’re using',
  idNumber: {
    nin: 'Enter your NIN',
    passport: 'Enter your passport number',
    drivers_licence: "Enter your driver's licence number",
  } satisfies Record<KycIdType, string>,
  idIssuingCountry: 'Choose the country that issued your passport',
  idExpiresOn: 'Enter the expiry date',
  idExpiresOnShape: 'Enter the date as YYYY-MM-DD',
  idScanFile: 'Add a photo of your ID',
  cacFile: 'Add your CAC certificate',
  occupation: 'Enter your occupation',
  sourceOfFunds: 'Choose where the money for this purchase comes from',
  sourceOfFundsNote: 'Tell us a little more',
  pep: 'Choose yes or no',
  pepNote: 'Tell us which role, and who holds it',
  nextOfKinName: "Add your next of kin's name",
  relationship: 'Say how they’re related to you',
  groupPhone: 'Add their phone number',
  employerName: "Add the employer's name",
  jointName: "Add the joint applicant's name",
  choose: 'Choose from the list',
  declarationConfirmed: 'Tick the box to confirm your details are true',
  declarationName: 'Type your full name to sign',
  tooLong: (max: number) => `Use ${max} characters or fewer`,
} as const

/** The form's fields in the order the page asks them: the summary and the first error follow it. */
export const APPLICATION_FIELD_ORDER = [
  'kind',
  'name',
  'rcNumber',
  'directorName',
  'cacFile',
  'phone',
  'email',
  'country',
  'address',
  'idType',
  'idIssuingCountry',
  'idNumber',
  'idExpiresOn',
  'idScanFile',
  'occupation',
  'sourceOfFunds',
  'sourceOfFundsNote',
  'pep',
  'pepNote',
  'nextOfKinName',
  'nextOfKinRelationship',
  'nextOfKinPhone',
  'employerName',
  'employerAddress',
  'preferredContact',
  'heardFrom',
  'heardFromNote',
  'jointName',
  'jointRelationship',
  'jointPhone',
  'jointEmail',
  'interest',
  'planTemplateId',
  'declarationConfirmed',
  'declarationName',
] as const
export type ApplicationFieldKey = (typeof APPLICATION_FIELD_ORDER)[number]

const M = APPLICATION_FIELD_MESSAGES
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/

const text = (v: ApplicationValues, key: string): string => (v[key] ?? '').trim()

/**
 * A phone as E.164, or null when it can't be one: "+44…" and "0044…" stand as typed; anything
 * else is a national number after the chosen code (default Nigeria), its leading 0 dropped.
 */
export function applicationPhone(code: string | undefined, raw: string | undefined): string | null {
  const v = (raw ?? '').replace(/[\s().-]/g, '')
  if (v === '') return null
  let e164: string
  if (v.startsWith('+')) e164 = v
  else if (v.startsWith('00')) e164 = `+${v.slice(2)}`
  else e164 = `+${(code ?? '').replace(/\D/g, '') || '234'}${v.replace(/^0/, '')}`
  return E164_PATTERN.test(e164) ? e164 : null
}

/** A real calendar day written YYYY-MM-DD (browsers without a date picker send text). */
function isDay(value: string): boolean {
  if (!DATE.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

function lengthWithin(value: string, min: number, max: number, empty: string): string | null {
  if (value.length < min) return empty
  return value.length > max ? M.tooLong(max) : null
}

const isIdType = (v: string): v is KycIdType => (KYC_ID_TYPES as readonly string[]).includes(v)
const isCompany = (v: ApplicationValues) => text(v, 'kind') === 'company'
const filled = (v: ApplicationValues, keys: readonly string[]) => keys.some((k) => text(v, k))

/** The fields that apply to these answers under these rules, in the form's order. */
export function applicableFields(
  v: ApplicationValues,
  rules: ApplicationCheckRules,
): ApplicationFieldKey[] {
  const company = isCompany(v)
  const idType = text(v, 'idType')
  const q = rules.questions
  const applies: Record<ApplicationFieldKey, boolean> = {
    kind: true,
    name: true,
    rcNumber: company,
    directorName: company,
    cacFile: company,
    phone: true,
    email: true,
    country: true,
    address: true,
    idType: true,
    idIssuingCountry: idType === 'passport',
    idNumber: true,
    idExpiresOn: idType === 'passport' || idType === 'drivers_licence',
    idScanFile: true,
    occupation: !company,
    sourceOfFunds: rules.sourceOfFundsRequired,
    sourceOfFundsNote: rules.sourceOfFundsRequired && text(v, 'sourceOfFunds') === 'other',
    pep: true,
    pepNote: text(v, 'pep') === 'yes',
    nextOfKinName: q.nextOfKin,
    nextOfKinRelationship: q.nextOfKin,
    nextOfKinPhone: q.nextOfKin,
    employerName: q.employer,
    employerAddress: q.employer,
    preferredContact: q.preferredContact,
    heardFrom: q.heardFrom,
    heardFromNote: q.heardFrom && text(v, 'heardFrom') === 'other',
    jointName: q.jointApplicant,
    jointRelationship: q.jointApplicant,
    jointPhone: q.jointApplicant,
    jointEmail: q.jointApplicant,
    interest: true,
    planTemplateId: true,
    declarationConfirmed: true,
    declarationName: true,
  }
  return APPLICATION_FIELD_ORDER.filter((k) => applies[k])
}

const NEXT_OF_KIN = ['nextOfKinName', 'nextOfKinRelationship', 'nextOfKinPhone'] as const
const EMPLOYER = ['employerName', 'employerAddress'] as const
const JOINT = ['jointName', 'jointRelationship', 'jointPhone', 'jointEmail'] as const

/** An optional group's phone: blank is fine until the group is started, then needed and valid. */
function groupPhone(v: ApplicationValues, key: string, started: boolean): string | null {
  const raw = text(v, key)
  if (!raw) return started ? M.groupPhone : null
  return applicationPhone(undefined, raw) ? null : M.phoneInvalid
}

/** What's wrong with one field (it must apply), or null. Files are checked by presence only. */
export function checkApplicationField(
  key: ApplicationFieldKey,
  v: ApplicationValues,
  rules: ApplicationCheckRules,
): string | null {
  const value = text(v, key)
  const company = isCompany(v)
  switch (key) {
    case 'kind':
      return value === 'individual' || value === 'company' ? null : M.kind
    case 'name':
      return lengthWithin(value, 2, CONTACT_NAME_MAX, company ? M.companyName : M.name)
    case 'rcNumber':
      return lengthWithin(value, 1, CONTACT_CODE_MAX, M.rcNumber)
    case 'directorName':
      return lengthWithin(value, 2, CONTACT_NAME_MAX, M.directorName)
    case 'cacFile':
      return value ? null : M.cacFile
    case 'idScanFile':
      return value ? null : M.idScanFile
    case 'phone':
      if (!value) return M.phone
      return applicationPhone(v.phoneCode, value) ? null : M.phoneInvalid
    case 'email':
    case 'jointEmail':
      if (!value) return null
      if (value.length > CONTACT_EMAIL_MAX) return M.tooLong(CONTACT_EMAIL_MAX)
      return EMAIL.test(value) ? null : M.email
    case 'country':
      return /^[A-Za-z]{2}$/.test(value) ? null : M.country
    case 'address':
      return lengthWithin(value, 5, CONTACT_ADDRESS_MAX, company ? M.companyAddress : M.address)
    case 'idType':
      return isIdType(value) ? null : M.idType
    case 'idIssuingCountry':
      return /^[A-Za-z]{2}$/.test(value) ? null : M.idIssuingCountry
    case 'idNumber': {
      const type = text(v, 'idType')
      if (!isIdType(type)) return null
      if (!value) return M.idNumber[type]
      // The KYC sheet's words (decision 0041): they describe the number, never repeat it.
      return validateIdNumber(type, value)
    }
    case 'idExpiresOn': {
      if (!value) return M.idExpiresOn
      if (!isDay(value)) return M.idExpiresOnShape
      const type = text(v, 'idType')
      return idExpired(value, rules.today) && isIdType(type) ? idExpiredMessage(type) : null
    }
    case 'occupation':
      return lengthWithin(value, 2, KYC_OCCUPATION_MAX, M.occupation)
    case 'sourceOfFunds':
      return (KYC_SOURCES_OF_FUNDS as readonly string[]).includes(value) ? null : M.sourceOfFunds
    case 'sourceOfFundsNote':
      return lengthWithin(value, KYC_NOTE_MIN, KYC_NOTE_MAX, M.sourceOfFundsNote)
    case 'pep':
      return value === 'yes' || value === 'no' ? null : M.pep
    case 'pepNote':
      return lengthWithin(value, KYC_NOTE_MIN, KYC_NOTE_MAX, M.pepNote)
    case 'nextOfKinName':
      return filled(v, NEXT_OF_KIN)
        ? lengthWithin(value, 2, CONTACT_NAME_MAX, M.nextOfKinName)
        : null
    case 'nextOfKinRelationship':
    case 'jointRelationship': {
      const started = filled(v, key === 'jointRelationship' ? JOINT : NEXT_OF_KIN)
      return started ? lengthWithin(value, 2, 80, M.relationship) : null
    }
    case 'nextOfKinPhone':
      return groupPhone(v, key, filled(v, NEXT_OF_KIN))
    case 'employerName':
      return filled(v, EMPLOYER) ? lengthWithin(value, 2, 120, M.employerName) : null
    case 'employerAddress':
      return value.length > CONTACT_ADDRESS_MAX ? M.tooLong(CONTACT_ADDRESS_MAX) : null
    case 'preferredContact':
      return !value || (PREFERRED_CONTACT_METHODS as readonly string[]).includes(value)
        ? null
        : M.choose
    case 'heardFrom':
      return !value || (HEARD_FROM_SOURCES as readonly string[]).includes(value) ? null : M.choose
    case 'heardFromNote':
      return value.length > 120 ? M.tooLong(120) : null
    case 'jointName':
      return filled(v, JOINT) ? lengthWithin(value, 2, CONTACT_NAME_MAX, M.jointName) : null
    case 'jointPhone':
      return groupPhone(v, key, filled(v, JOINT))
    case 'interest':
      return !value || /^(unit|type):[0-9a-f-]{36}$/i.test(value) ? null : M.choose
    case 'planTemplateId':
      return !value || UUID.test(value) ? null : M.choose
    case 'declarationConfirmed':
      return value === 'on' || value === 'true' ? null : M.declarationConfirmed
    case 'declarationName':
      return lengthWithin(value, 2, CONTACT_NAME_MAX, M.declarationName)
  }
}

/** Every applicable field's problem, in the form's order (empty when the answers are complete). */
export function checkApplication(
  v: ApplicationValues,
  rules: ApplicationCheckRules,
): Partial<Record<ApplicationFieldKey, string>> {
  const out: Partial<Record<ApplicationFieldKey, string>> = {}
  for (const key of applicableFields(v, rules)) {
    const problem = checkApplicationField(key, v, rules)
    if (problem) out[key] = problem
  }
  return out
}
