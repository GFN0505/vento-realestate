import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import {
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
} from '../common/text'
import { contactAddress, contactCountry } from '../contacts/schema'
import { kycStatus } from './buyers-schema'
import {
  KYC_DIRECTOR_NAME_MAX,
  KYC_DIRECTOR_NAME_MIN,
  KYC_DOCUMENT_KINDS,
  KYC_ID_TYPES,
  KYC_NOTE_MAX,
  KYC_NOTE_MIN,
  KYC_OCCUPATION_MAX,
  KYC_OCCUPATION_MIN,
  KYC_REVIEW_OUTCOMES,
  KYC_SOURCES_OF_FUNDS,
  normaliseIdNumber,
  validateIdNumber,
} from './kyc'

// Buyer KYC (Sales slice 2 plan §4). The ID number travels only in this POST body, is checked
// here without ever being echoed (decision 0041) and is never returned: the API answers with the
// mask. Inputs are strict; a field left out stays as it was, a blank optional one clears it.

export const kycIdType = z.enum(KYC_ID_TYPES, { message: 'Choose the ID type' })
export const kycSourceOfFunds = z.enum(KYC_SOURCES_OF_FUNDS, {
  message: 'Choose where the money comes from',
})
export const kycDocumentKind = z.enum(KYC_DOCUMENT_KINDS)
export const kycReviewOutcome = z.enum(KYC_REVIEW_OUTCOMES)

const expectedVersion = z.number().int().min(1)

const optionalLine = (min: number, max: number, short: string) =>
  z
    .string()
    .trim()
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine((v) => v === '' || v.length >= min, { message: short })
    .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish()

const note = (empty: string) =>
  z
    .string()
    .trim()
    .min(KYC_NOTE_MIN, { message: empty })
    .max(KYC_NOTE_MAX, { message: `Use ${KYC_NOTE_MAX} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

const optionalNote = z
  .string()
  .trim()
  .max(KYC_NOTE_MAX, { message: `Use ${KYC_NOTE_MAX} characters or fewer` })
  .refine((v) => v === '' || v.length >= KYC_NOTE_MIN, { message: 'Write a little more' })
  .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
  .transform((v) => (v === '' ? null : v))
  .nullish()

/**
 * The ID number as typed: only sent when typed or replaced. Normalised (no spaces or dashes,
 * upper case); its rules depend on the type, checked below and again in the service.
 */
const idNumber = z
  .string()
  .max(40, { message: 'Enter the ID number as printed' })
  .transform(normaliseIdNumber)

export const kycByContact = z.strictObject({ contactId: id })

export const saveKycInput = z
  .strictObject({
    contactId: id,
    /** The KYC record's version, as the sheet loaded it. */
    expectedVersion,
    /** A company's director (the KYC subject); ignored for a person. */
    directorName: optionalLine(
      KYC_DIRECTOR_NAME_MIN,
      KYC_DIRECTOR_NAME_MAX,
      "Enter the director's full name",
    ),
    idType: kycIdType.optional(),
    /** Passports only. */
    idIssuingCountry: contactCountry.nullish(),
    idNumber: idNumber.optional(),
    idExpiresOn: isoDate.nullish(),
    /** A new photo or scan of the ID: the caller's finished `kyc_document` upload. */
    idScanFileId: id.optional(),
    /** A company's CAC certificate: the caller's finished `kyc_document` upload. */
    cacFileId: id.optional(),
    /** The contact's address (residential, or registered for a company). */
    address: contactAddress,
    occupation: optionalLine(KYC_OCCUPATION_MIN, KYC_OCCUPATION_MAX, 'Enter an occupation'),
    sourceOfFunds: kycSourceOfFunds.nullish(),
    sourceOfFundsNote: optionalNote,
    pep: z.boolean().optional(),
    pepNote: optionalNote,
  })
  .superRefine((v, ctx) => {
    if (v.idNumber !== undefined && v.idType) {
      const problem = validateIdNumber(v.idType, v.idNumber)
      if (problem) ctx.addIssue({ code: 'custom', path: ['idNumber'], message: problem })
    }
    if (v.sourceOfFunds === 'other' && !v.sourceOfFundsNote) {
      ctx.addIssue({
        code: 'custom',
        path: ['sourceOfFundsNote'],
        message: 'Tell us more about where the money comes from',
      })
    }
    if (v.pep === true && !v.pepNote) {
      ctx.addIssue({
        code: 'custom',
        path: ['pepNote'],
        message: 'Say which public role, and the checks you did',
      })
    }
  })
export type SaveKycInput = z.input<typeof saveKycInput>

export const verifyKycInput = z.strictObject({
  contactId: id,
  expectedVersion,
  /** Required when the record is flagged or the buyer is a PEP (BAD_REQUEST `note_required`). */
  note: optionalNote,
})

export const flagKycInput = z.strictObject({
  contactId: id,
  expectedVersion,
  note: note('Say what needs checking'),
})

export const kycFileLinkInput = z.strictObject({ contactId: id, fileId: id })

// Outputs -----------------------------------------------------------------------------------

const person = z.object({ name: z.string() })

export const kycFile = z.object({
  fileId: id,
  name: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  addedAt: z.iso.datetime(),
})

export const kycReview = z.object({
  outcome: kycReviewOutcome,
  by: person,
  at: z.iso.datetime(),
  /** The note is AML evidence for people who handle KYC; it never reaches the audit trail. */
  note: z.string().nullable(),
  /** "No one else could verify": the maker or agent verified because nobody else could. */
  noOtherVerifier: z.boolean(),
})

export const kycDetail = z.object({
  contactId: id,
  status: kycStatus,
  directorName: z.string().nullable(),
  idType: kycIdType.nullable(),
  idIssuingCountry: z.string().nullable(),
  /** "•••••3921": never more than the last four (decision 0041). */
  idMasked: z.string().nullable(),
  idExpiresOn: isoDate.nullable(),
  idExpired: z.boolean(),
  idScan: kycFile.nullable(),
  cacCertificate: kycFile.nullable(),
  address: z.string().nullable(),
  occupation: z.string().nullable(),
  sourceOfFunds: kycSourceOfFunds.nullable(),
  sourceOfFundsNote: z.string().nullable(),
  pep: z.boolean().nullable(),
  pepNote: z.string().nullable(),
  savedAt: z.iso.datetime().nullable(),
  savedBy: person.nullable(),
  decision: kycReview.nullable(),
  /** The latest few, newest first. */
  reviews: z.array(kycReview),
  /** Asked for every buyer until compliance confirms the statutory threshold. */
  sourceOfFundsRequired: z.boolean(),
  /** What's left, in the form's words. */
  missing: z.array(z.string()),
  version: z.number().int(),
  can: z.object({
    save: z.boolean(),
    verify: z.boolean(),
    flag: z.boolean(),
    openFiles: z.boolean(),
  }),
  /** Why Verify is refused for this viewer, in place ("You entered these details, …"). */
  refusals: z.object({ verify: z.string().optional() }),
})
export type KycDetail = z.infer<typeof kycDetail>

export const kycFileLinkOutput = z.object({ url: z.string(), expiresAt: z.iso.datetime() })
