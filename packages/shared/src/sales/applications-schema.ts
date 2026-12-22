import { z } from 'zod'
import { id, isoDate, paginated, paginationInput } from '../common/schemas'
import {
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
} from '../common/text'
import { CONTACT_ADDRESS_MAX, CONTACT_NAME_MAX, CONTACT_NAME_MIN } from '../contacts/catalog'
import {
  buyerPhone,
  contactCountry,
  contactEmail,
  contactKind,
  contactMatch,
  contactRcNumber,
  contactTimeZone,
} from '../contacts/schema'
import { applicationPhone, checkApplication } from './application-checks'
import { formSnapshot } from './application-form-schema'
import {
  APPLICATION_CHIPS,
  APPLICATION_DECLINE_NOTE_MAX,
  APPLICATION_DECLINE_NOTE_MIN,
  APPLICATION_DECLINE_REASONS,
  APPLICATION_ERASED_REASONS,
  APPLICATION_LIST_SORTS,
  APPLICATION_PREFILL_NAME_MAX,
  APPLICATION_STATUSES,
  APPLICATION_WITHDRAWN_REASONS,
  type ApplicationQuestions,
  HEARD_FROM_SOURCES,
  idExpiredMessage,
  PREFERRED_CONTACT_METHODS,
} from './applications'
import { duplicateOverride, kycStatus } from './buyers-schema'
import {
  idExpired,
  KYC_DIRECTOR_NAME_MAX,
  KYC_DIRECTOR_NAME_MIN,
  KYC_DOCUMENT_KINDS,
  KYC_ID_TYPES,
  KYC_NOTE_MAX,
  KYC_NOTE_MIN,
  KYC_OCCUPATION_MAX,
  KYC_OCCUPATION_MIN,
  KYC_SOURCES_OF_FUNDS,
  normaliseIdNumber,
  validateIdNumber,
} from './kyc'

// The buyer application form (Sales slice 4 plan §5): the staff procedures' inputs and outputs,
// the optional answers (v1) and what a submission is once its multipart fields are parsed. The
// ID number travels only in the submission and is never echoed or returned (decision 0041).

export const applicationStatus = z.enum(APPLICATION_STATUSES)
export const applicationChip = z.enum(APPLICATION_CHIPS)
export const applicationDeclineReason = z.enum(APPLICATION_DECLINE_REASONS, {
  message: 'Choose why you’re declining',
})
export const applicationWithdrawnReason = z.enum(APPLICATION_WITHDRAWN_REASONS)
export const applicationErasedReason = z.enum(APPLICATION_ERASED_REASONS)

const noHidden = (v: string) => !hasHiddenCharacters(v)
const noHiddenText = (v: string) => !hasHiddenCharactersInText(v)

/** One line, required: trimmed, `min`–`max` characters, no hidden characters. */
const line = (min: number, max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(min, { message: empty })
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })

/** One line, optional: blank becomes null. */
const optionalLine = (min: number, max: number, short: string) =>
  z
    .string()
    .trim()
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine((v) => v === '' || v.length >= min, { message: short })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish()

const optionalPhone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(z.union([z.literal(''), buyerPhone]))
  .transform((v) => (v === '' ? null : v))
  .nullish()

// Send, Send again, Withdraw ------------------------------------------------------------------

/** A unit or a type the prospect is considering: never both. */
export const applicationInterestInput = z.union([
  z.strictObject({ unitId: id }),
  z.strictObject({ unitTypeId: id }),
])

export const sendApplicationInput = z.strictObject({
  projectId: id,
  /** Pre-filled on the form; never trusted for matching (spec). */
  prospect: z
    .strictObject({
      name: optionalLine(
        CONTACT_NAME_MIN,
        APPLICATION_PREFILL_NAME_MAX,
        'Enter at least 2 letters',
      ),
      phone: optionalPhone,
    })
    .optional(),
  interest: applicationInterestInput.optional(),
  planTemplateId: id.optional(),
})
export type SendApplicationInput = z.input<typeof sendApplicationInput>

export const applicationById = z.strictObject({ id })

export const declineApplicationInput = z
  .strictObject({
    id,
    /** The version the review loaded: a decision a moment ago gives CONFLICT `stale`. */
    expectedVersion: z.number().int().min(1),
    reason: applicationDeclineReason,
    note: z
      .string()
      .trim()
      .max(APPLICATION_DECLINE_NOTE_MAX, {
        message: `Use ${APPLICATION_DECLINE_NOTE_MAX} characters or fewer`,
      })
      .refine((v) => v === '' || v.length >= APPLICATION_DECLINE_NOTE_MIN, {
        message: 'Write a little more',
      })
      .refine(noHiddenText, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
      .transform((v) => (v === '' ? null : v))
      .nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.reason === 'other' && !v.note) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'Say why you’re declining' })
    }
  })
export type DeclineApplicationInput = z.input<typeof declineApplicationInput>

export const listApplicationsInput = paginationInput.extend({
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  chip: applicationChip.optional(),
  /** An applicant's name, or "APP-0031" / "31". */
  q: z.string().trim().max(120).optional(),
  projectId: id.optional(),
  /** The location filter (decision 0014), within the member's company limits. */
  entityId: id.optional(),
  sort: z.enum(APPLICATION_LIST_SORTS).default('sent'),
  dir: z.enum(['asc', 'desc']).default('desc'),
})
export type ListApplicationsInput = z.input<typeof listApplicationsInput>

/** The Applications tab's badge: the To review count in the same company and project scope. */
export const applicationsToReviewCountInput = z.strictObject({
  projectId: id.optional(),
  /** The location filter (decision 0014), within the member's company limits. */
  entityId: id.optional(),
})
export type ApplicationsToReviewCountInput = z.input<typeof applicationsToReviewCountInput>

/** The Print form PDF of a project's company: blank, no link, no personal data. */
export const blankApplicationPdfInput = z.strictObject({ projectId: id })

// Outputs -------------------------------------------------------------------------------------

const named = z.object({ id, name: z.string() })

/** "A-14", "3-bed terrace", with the plan: what the link named or the applicant chose. */
export const applicationInterest = z.object({
  unit: z.object({ id, number: z.string() }).nullable(),
  unitType: named.nullable(),
  plan: named.nullable(),
  /** "A-14 · 24 months", "3-bed terrace", "24 months". */
  label: z.string(),
  /** The unit (or a unit of the type) can be reserved now. */
  sellable: z.boolean(),
})
export type ApplicationInterest = z.infer<typeof applicationInterest>

export const applicationRow = z.object({
  id,
  /** "APP-0031". */
  number: z.string(),
  /** As it reads now: a `sent` link past its expiry is `expired`. */
  status: applicationStatus,
  /** What they typed, else the name the link was sent to; null once erased or not given. */
  applicantName: z.string().nullable(),
  project: named,
  entityId: id,
  /** The interest's label, or null. */
  interest: z.string().nullable(),
  sentAt: z.iso.datetime(),
  sentByName: z.string(),
  expiresAt: z.iso.datetime(),
  submittedAt: z.iso.datetime().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  withdrawnReason: applicationWithdrawnReason.nullable(),
  /** The newer link Send again made. */
  replacedBy: z.object({ id, number: z.string() }).nullable(),
  erasedAt: z.iso.datetime().nullable(),
  /** Why the personal data is gone ("Not reviewed in time"); null while it isn't. */
  erasedReason: applicationErasedReason.nullable(),
})
export type ApplicationRow = z.infer<typeof applicationRow>

export const applicationList = paginated(applicationRow).extend({
  /** Submitted and waiting, in the same filters without the chip: the tab's badge. */
  toReview: z.number().int().min(0),
})
export type ApplicationList = z.infer<typeof applicationList>

export const applicationsToReviewCount = z.object({ count: z.number().int().min(0) })
export type ApplicationsToReviewCount = z.infer<typeof applicationsToReviewCount>

export const sendApplicationOutput = z.object({
  application: applicationRow,
  /** The link, returned once (Send and Send again only); never stored in plain. */
  url: z.string(),
  /** The Lagos day it stops working. */
  expiresOn: isoDate,
})
export type SendApplicationOutput = z.infer<typeof sendApplicationOutput>

const applicationFileKind = z.enum(KYC_DOCUMENT_KINDS)

export const applicationDetail = z.object({
  id,
  number: z.string(),
  status: applicationStatus,
  version: z.number().int().min(1),
  project: named,
  entityId: id,
  sentAt: z.iso.datetime(),
  sentByName: z.string(),
  expiresAt: z.iso.datetime(),
  /** Who the agent sent it to (staff typed it); null once erased. */
  prospect: z.object({ name: z.string().nullable(), phone: z.string().nullable() }).nullable(),
  submittedAt: z.iso.datetime().nullable(),
  decision: z
    .object({
      at: z.iso.datetime(),
      byName: z.string(),
      reason: applicationDeclineReason.nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
  withdrawn: z
    .object({
      at: z.iso.datetime(),
      byName: z.string().nullable(),
      reason: applicationWithdrawnReason,
    })
    .nullable(),
  replaces: z.object({ id, number: z.string() }).nullable(),
  replacedBy: z.object({ id, number: z.string() }).nullable(),
  /** The buyer it became (accepted only). */
  contactId: id.nullable(),
  /** What they typed about themselves; null until submitted and once erased. */
  applicant: z
    .object({
      kind: contactKind,
      name: z.string(),
      phone: z.string(),
      email: z.string().nullable(),
      country: z.string(),
      address: z.string(),
      rcNumber: z.string().nullable(),
      directorName: z.string().nullable(),
    })
    .nullable(),
  /** The KYC part, only with Compliance view (else null and `kycHidden`). Never the number. */
  kyc: z
    .object({
      idType: z.enum(KYC_ID_TYPES),
      idIssuingCountry: z.string().nullable(),
      /** "•••••3921". */
      idMasked: z.string(),
      idExpiresOn: isoDate.nullable(),
      occupation: z.string().nullable(),
      sourceOfFunds: z.enum(KYC_SOURCES_OF_FUNDS).nullable(),
      sourceOfFundsNote: z.string().nullable(),
      pep: z.boolean(),
      pepNote: z.string().nullable(),
    })
    .nullable(),
  kycHidden: z.boolean(),
  /** The scans still held for review (kind only; open them through a 5-minute link). */
  files: z.array(z.object({ kind: applicationFileKind })),
  answers: z.lazy(() => applicationAnswers).nullable(),
  interest: applicationInterest.nullable(),
  /** The questions and declaration it was answered under, with the typed name. */
  form: formSnapshot.nullable(),
  declaration: z.object({ name: z.string(), declaredAt: z.iso.datetime() }).nullable(),
  /** The duplicate check while it waits: phone, email, RC number and, with Compliance view, the ID. */
  matches: z.array(z.lazy(() => applicationMatch)),
  /** Refused submits so far (10 locks the link). */
  refusals: z.number().int().min(0),
  erasedAt: z.iso.datetime().nullable(),
  erasedReason: applicationErasedReason.nullable(),
  can: z.object({
    accept: z.boolean(),
    decline: z.boolean(),
    resend: z.boolean(),
    withdraw: z.boolean(),
    scan: z.boolean(),
  }),
})
export type ApplicationDetail = z.infer<typeof applicationDetail>

/** What a contact matched an application on: the duplicate check's keys, and the ID number. */
export const APPLICATION_MATCH_KEYS = ['phone', 'email', 'rc_number', 'id'] as const

/**
 * A contact the application matches, as the duplicate panel shows it (the buyer sheet's
 * `contactMatch`). One the viewer can't open has no id or name (security M2). An ID match (shown
 * only with Compliance view) can't be accepted as a new buyer: Use them, or decline.
 */
export const applicationMatch = contactMatch.extend({
  matchedOn: z.array(z.enum(APPLICATION_MATCH_KEYS)),
  /** null, with no roles or buyer-since, when the viewer can't open the match (security review). */
  kind: contactKind.nullable(),
})
export type ApplicationMatch = z.infer<typeof applicationMatch>

// Accept, the scans, the buyer page ---------------------------------------------------------

/**
 * Accept (sales.create and compliance.edit): as a new buyer, or for an existing contact the
 * duplicate panel offered (**Use {name}**). `timeZone` only for a country with several zones.
 */
export const acceptApplicationInput = z.strictObject({
  id,
  expectedVersion: z.number().int().min(1),
  as: z.discriminatedUnion('mode', [
    z.strictObject({
      mode: z.literal('new'),
      duplicateOverride: duplicateOverride.optional(),
      timeZone: contactTimeZone,
    }),
    z.strictObject({ mode: z.literal('existing'), contactId: id, timeZone: contactTimeZone }),
  ]),
})
export type AcceptApplicationInput = z.input<typeof acceptApplicationInput>

/** The done panel: who the buyer is now, their KYC, and what they were interested in. */
export const acceptApplicationOutput = z.object({
  contactId: id,
  name: z.string(),
  kycStatus,
  /** The interest as it stands now: **Reserve A-14** only while `sellable`. */
  interest: applicationInterest.nullable(),
})
export type AcceptApplicationOutput = z.infer<typeof acceptApplicationOutput>

export const applicationScanLinkInput = z.strictObject({
  id,
  kind: z.enum(KYC_DOCUMENT_KINDS),
})
export type ApplicationScanLinkInput = z.input<typeof applicationScanLinkInput>

/** A 5-minute download link (never shown inline: not malware-scanned yet, decision 0047). */
export const applicationScanLink = z.object({ url: z.string(), expiresAt: z.iso.datetime() })

export const applicationsForBuyerInput = z.strictObject({ contactId: id })

/** "From their application" on the buyer page: what an accepted application told us. */
export const applicationForBuyer = z.object({
  id,
  number: z.string(),
  submittedAt: z.iso.datetime(),
  project: named,
  answers: z.lazy(() => applicationAnswers).nullable(),
  /** "A-14 · 24 months", or null. */
  interest: z.string().nullable(),
  declaration: z.object({
    /** The text it was answered under (null if the snapshot can't be read). */
    text: z.string().nullable(),
    name: z.string(),
    declaredAt: z.iso.datetime(),
  }),
})
export type ApplicationForBuyer = z.infer<typeof applicationForBuyer>

export const applicationsForBuyer = z.object({ items: z.array(applicationForBuyer) })
export type ApplicationsForBuyer = z.infer<typeof applicationsForBuyer>

// What the applicant answers ------------------------------------------------------------------

const personName = line(CONTACT_NAME_MIN, CONTACT_NAME_MAX, 'Enter a name of at least 2 characters')
const shortLine = (empty: string) => line(2, 80, empty)

/**
 * The optional answers, version 1, as stored in `sales_application_details.answers`. Each part is
 * present only when the company asked it and the applicant answered. The joint applicant is for
 * information only: never a contact, buyer or KYC (spec).
 */
export const applicationAnswers = z.strictObject({
  v: z.literal(1),
  nextOfKin: z
    .strictObject({
      name: personName,
      relationship: shortLine('Say how they’re related to you'),
      phone: buyerPhone,
    })
    .optional(),
  employer: z
    .strictObject({
      name: line(2, 120, 'Enter the employer’s name'),
      address: optionalLine(2, CONTACT_ADDRESS_MAX, 'Enter the address'),
    })
    .optional(),
  preferredContact: z.enum(PREFERRED_CONTACT_METHODS, { message: 'Choose one' }).optional(),
  heardFrom: z
    .strictObject({
      source: z.enum(HEARD_FROM_SOURCES, { message: 'Choose one' }),
      note: optionalLine(2, 120, 'Write a little more'),
    })
    .optional(),
  jointApplicant: z
    .strictObject({
      name: personName,
      relationship: shortLine('Say how they’re related to you'),
      phone: optionalPhone,
      email: contactEmail,
    })
    .optional(),
})
export type ApplicationAnswers = z.infer<typeof applicationAnswers>

/** A form field as the browser sends it: absent or text. */
const field = z.string().optional()
const filled = (v: string | undefined): v is string => v !== undefined && v.trim() !== ''

/**
 * The submission's text fields as `multipart/form-data` sends them (files are checked apart, by
 * content). Everything is a string; `applicationSubmissionFor` turns it into what's stored, under
 * the rules of the link's snapshot. The honeypot (`website`) is checked before this runs.
 */
export const applicationSubmissionFields = z.object({
  kind: field,
  name: field,
  /** The country code chosen beside the phone ("234"); a number typed with + or 00 overrides it. */
  phoneCode: field,
  phone: field,
  email: field,
  country: field,
  address: field,
  rcNumber: field,
  directorName: field,
  idType: field,
  idIssuingCountry: field,
  idNumber: field,
  idExpiresOn: field,
  occupation: field,
  sourceOfFunds: field,
  sourceOfFundsNote: field,
  pep: field,
  pepNote: field,
  nextOfKinName: field,
  nextOfKinRelationship: field,
  nextOfKinPhone: field,
  employerName: field,
  employerAddress: field,
  preferredContact: field,
  heardFrom: field,
  heardFromNote: field,
  jointName: field,
  jointRelationship: field,
  jointPhone: field,
  jointEmail: field,
  /** `unit:<id>` or `type:<id>`, or blank. */
  interest: field,
  planTemplateId: field,
  declarationConfirmed: field,
  declarationName: field,
})
export type ApplicationSubmissionFields = z.input<typeof applicationSubmissionFields>

/** The rules a submission is checked under: the link's snapshot and the day. */
export type SubmissionRules = {
  questions: ApplicationQuestions
  /** Whether source of funds must be given (applicationSofRequired, for the chosen interest). */
  sourceOfFundsRequired: boolean
  /** Lagos today: an ID that expired before it is refused. */
  today: string
}

const kycNote = (empty: string) =>
  z
    .string()
    .trim()
    .min(KYC_NOTE_MIN, { message: empty })
    .max(KYC_NOTE_MAX, { message: `Use ${KYC_NOTE_MAX} characters or fewer` })
    .refine(noHiddenText, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

const interestValue = z
  .string()
  .trim()
  .regex(/^(unit|type):[0-9a-f-]{36}$/i, { message: 'Choose from the list' })
  .transform((v) => {
    const [kind, value] = v.split(':') as ['unit' | 'type', string]
    return kind === 'unit' ? { unitId: value } : { unitTypeId: value }
  })
  .pipe(applicationInterestInput)

/**
 * What a submission becomes once checked under `rules`: the shape stored in
 * `sales_application_details` (the ID number normalised, still to be sealed). Field messages are
 * the KYC sheet's; none echoes the ID number.
 */
export function applicationSubmissionFor(rules: SubmissionRules) {
  return applicationSubmissionFields.transform((f, ctx) => {
    const issue = (path: string, message: string) => {
      ctx.addIssue({ code: 'custom', path: [path], message })
    }
    // The page's own checks first (application-checks.ts), so the words match the script's.
    // Files are checked by content apart from this; their presence isn't a text field.
    const checked = Object.entries(checkApplication(f, rules)).filter(
      ([key]) => key !== 'idScanFile' && key !== 'cacFile',
    )
    if (checked.length) {
      for (const [key, message] of checked) issue(key, message)
      return z.NEVER
    }
    const parse = <T>(path: string, schema: z.ZodType<T>, value: unknown): T | undefined => {
      const r = schema.safeParse(value)
      if (r.success) return r.data
      issue(path, r.error.issues[0]?.message ?? 'Check this field')
      return undefined
    }
    const kind = parse('kind', contactKind, f.kind)
    const name = parse('name', personName, f.name ?? '')
    const phone = parse(
      'phone',
      buyerPhone,
      applicationPhone(f.phoneCode, f.phone) ?? f.phone ?? '',
    )
    const email = parse('email', contactEmail, f.email ?? '')
    const country = parse('country', contactCountry, f.country ?? '')
    const address = parse(
      'address',
      line(5, CONTACT_ADDRESS_MAX, 'Enter the address'),
      f.address ?? '',
    )
    const company = kind === 'company'
    const rcNumber = company
      ? parse(
          'rcNumber',
          contactRcNumber.refine((v) => v != null, { message: 'Enter the RC number' }),
          f.rcNumber ?? '',
        )
      : null
    const directorName = company
      ? parse(
          'directorName',
          line(KYC_DIRECTOR_NAME_MIN, KYC_DIRECTOR_NAME_MAX, "Enter the director's full name"),
          f.directorName ?? '',
        )
      : null
    const idType = parse(
      'idType',
      z.enum(KYC_ID_TYPES, { message: 'Choose the ID type' }),
      f.idType,
    )
    const idNumber = normaliseIdNumber(f.idNumber ?? '')
    if (idType) {
      const problem = validateIdNumber(idType, idNumber)
      if (problem) issue('idNumber', problem)
    }
    const idIssuingCountry =
      idType === 'passport'
        ? parse('idIssuingCountry', contactCountry, f.idIssuingCountry ?? '')
        : null
    const expires = idType === 'passport' || idType === 'drivers_licence'
    const idExpiresOn = expires
      ? parse('idExpiresOn', z.iso.date({ message: 'Enter the expiry date' }), f.idExpiresOn)
      : null
    if (idExpiresOn && idExpired(idExpiresOn, rules.today)) {
      issue('idExpiresOn', idExpiredMessage(idType ?? 'passport'))
    }
    const occupation =
      kind === 'individual'
        ? parse(
            'occupation',
            line(KYC_OCCUPATION_MIN, KYC_OCCUPATION_MAX, 'Enter your occupation'),
            f.occupation ?? '',
          )
        : null
    const sourceOfFunds = rules.sourceOfFundsRequired
      ? parse(
          'sourceOfFunds',
          z.enum(KYC_SOURCES_OF_FUNDS, { message: 'Choose where the money comes from' }),
          f.sourceOfFunds,
        )
      : null
    const sourceOfFundsNote =
      sourceOfFunds === 'other'
        ? parse(
            'sourceOfFundsNote',
            kycNote('Tell us more about where the money comes from'),
            f.sourceOfFundsNote ?? '',
          )
        : null
    const pep = parse('pep', z.enum(['yes', 'no'], { message: 'Answer yes or no' }), f.pep)
    const pepNote =
      pep === 'yes' ? parse('pepNote', kycNote('Say which public role'), f.pepNote ?? '') : null
    const answers = parseAnswers(answersOf(f, rules.questions), issue)
    const interest = filled(f.interest) ? parse('interest', interestValue, f.interest) : null
    const planTemplateId = filled(f.planTemplateId)
      ? parse('planTemplateId', id, f.planTemplateId?.trim())
      : null
    if (f.declarationConfirmed !== 'on' && f.declarationConfirmed !== 'true') {
      issue('declarationConfirmed', 'Tick to confirm these details are true')
    }
    const declarationName = parse(
      'declarationName',
      line(2, CONTACT_NAME_MAX, 'Type your full name'),
      f.declarationName ?? '',
    )
    if (
      kind === undefined ||
      name === undefined ||
      phone === undefined ||
      email === undefined ||
      country === undefined ||
      address === undefined ||
      rcNumber === undefined ||
      directorName === undefined ||
      idType === undefined ||
      idIssuingCountry === undefined ||
      idExpiresOn === undefined ||
      occupation === undefined ||
      sourceOfFunds === undefined ||
      sourceOfFundsNote === undefined ||
      pep === undefined ||
      pepNote === undefined ||
      answers === undefined ||
      interest === undefined ||
      planTemplateId === undefined ||
      declarationName === undefined
    ) {
      return z.NEVER
    }
    return {
      kind,
      name,
      phone,
      email: email ?? null,
      country,
      address,
      rcNumber: rcNumber ?? null,
      directorName,
      idType,
      idIssuingCountry,
      idNumber,
      idExpiresOn,
      occupation,
      sourceOfFunds,
      sourceOfFundsNote,
      pep: pep === 'yes',
      pepNote,
      answers,
      interest,
      planTemplateId,
      declarationName,
    }
  })
}
export type ApplicationSubmission = z.output<ReturnType<typeof applicationSubmissionFor>>

/**
 * The answers object from the flat fields, for the questions the snapshot asked only: anything
 * sent for a question that wasn't asked is ignored. A wholly blank optional part is left out.
 */
function answersOf(
  f: z.output<typeof applicationSubmissionFields>,
  q: ApplicationQuestions,
): Record<string, unknown> {
  const out: Record<string, unknown> = { v: 1 }
  // Every optional question may be left blank (design §2 step 5); a started group is checked whole.
  const phone = (raw: string | undefined) => applicationPhone(undefined, raw) ?? raw ?? ''
  if (q.nextOfKin && [f.nextOfKinName, f.nextOfKinRelationship, f.nextOfKinPhone].some(filled)) {
    out.nextOfKin = {
      name: f.nextOfKinName ?? '',
      relationship: f.nextOfKinRelationship ?? '',
      phone: phone(f.nextOfKinPhone),
    }
  }
  if (q.employer && [f.employerName, f.employerAddress].some(filled)) {
    out.employer = { name: f.employerName ?? '', address: f.employerAddress ?? '' }
  }
  if (q.preferredContact && filled(f.preferredContact)) out.preferredContact = f.preferredContact
  if (q.heardFrom && filled(f.heardFrom)) {
    out.heardFrom = { source: f.heardFrom, note: f.heardFromNote ?? '' }
  }
  const joint = [f.jointName, f.jointRelationship, f.jointPhone, f.jointEmail].some(filled)
  if (q.jointApplicant && joint) {
    out.jointApplicant = {
      name: f.jointName ?? '',
      relationship: f.jointRelationship ?? '',
      phone: phone(f.jointPhone),
      email: f.jointEmail ?? '',
    }
  }
  return out
}

/** The flat form field an answers issue belongs to ("nextOfKin.phone" → "nextOfKinPhone"). */
const ANSWER_FIELDS: Readonly<Record<string, string>> = {
  'nextOfKin.name': 'nextOfKinName',
  'nextOfKin.relationship': 'nextOfKinRelationship',
  'nextOfKin.phone': 'nextOfKinPhone',
  'employer.name': 'employerName',
  'employer.address': 'employerAddress',
  preferredContact: 'preferredContact',
  'heardFrom.source': 'heardFrom',
  'heardFrom.note': 'heardFromNote',
  'jointApplicant.name': 'jointName',
  'jointApplicant.relationship': 'jointRelationship',
  'jointApplicant.phone': 'jointPhone',
  'jointApplicant.email': 'jointEmail',
}

function parseAnswers(
  raw: Record<string, unknown>,
  issue: (path: string, message: string) => void,
): ApplicationAnswers | undefined {
  const r = applicationAnswers.safeParse(raw)
  if (r.success) return r.data
  for (const i of r.error.issues) {
    issue(ANSWER_FIELDS[i.path.join('.')] ?? 'answers', i.message)
  }
  return undefined
}
