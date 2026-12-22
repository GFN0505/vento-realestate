import { z } from 'zod'
import { id, isoDate, paginationInput } from '../common/schemas'
import {
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
} from '../common/text'
import { TIN_FOR_PERSON_MESSAGE, tinAllowed, VENDOR_ROLES } from '../contacts/catalog'
import {
  contactAddress,
  contactBase,
  contactEmail,
  contactKind,
  contactName,
  contactPhone,
  contactRcNumber,
  contactTin,
  vendorRole,
} from '../contacts/schema'
import { poRow } from './po-row'
import {
  MAX_VENDOR_TRADES,
  PAYMENT_TERMS_MAX,
  REGISTRATION_BODIES,
  REGISTRATION_EXPIRY_FLOOR,
  REGISTRATION_STATES,
  REGISTRATION_TEXT_MAX,
  REGISTRATION_TEXT_MIN,
  VENDOR_TRADES,
} from './procurement-catalog'

// Vendors and contractors (slice 4 PR 2, plan §5): contacts with the vendor or contractor role
// and their vendor profile, registrations and worked-out scorecard. Inputs are strict and their
// messages are the forms'; money in outputs is 2-dp text.

export const vendorTrade = z.enum(VENDOR_TRADES)
export const registrationBody = z.enum(REGISTRATION_BODIES, { message: 'Choose a body' })
export const vendorRegistrationState = z.enum(REGISTRATION_STATES)

const noHidden = (v: string) => !hasHiddenCharacters(v)

/** No repeats in a picked list (two "Steel" chips are one). */
const distinct = <T>(v: readonly T[]) => new Set(v).size === v.length

/** Only the vendor sheet's own roles: the service keeps any other role the contact holds. */
export const vendorRoles = z
  .array(vendorRole)
  .min(1, { message: 'Choose vendor, contractor or both' })
  .max(VENDOR_ROLES.length)
  .refine(distinct, { message: 'Choose each role once' })

export const vendorTrades = z
  .array(vendorTrade)
  .min(1, { message: 'Choose at least one trade' })
  .max(MAX_VENDOR_TRADES, { message: `Choose up to ${MAX_VENDOR_TRADES} trades` })
  .refine(distinct, { message: 'Choose each trade once' })

export const paymentTerms = z
  .string()
  .trim()
  .max(PAYMENT_TERMS_MAX, { message: `Use ${PAYMENT_TERMS_MAX} characters or fewer` })
  .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })
  .transform((v) => (v === '' ? null : v))
  .nullish()

const expectedVersion = z.number().int().min(1)

// Inputs ------------------------------------------------------------------------------------

export const createVendorInput = contactBase
  .extend({
    vatRegistered: z.boolean().default(false),
    roles: vendorRoles,
    trades: vendorTrades,
    paymentTerms,
  })
  .strict()
  .refine((v) => tinAllowed(v.kind, v.tin), { path: ['tin'], message: TIN_FOR_PERSON_MESSAGE })
export type CreateVendorInput = z.input<typeof createVendorInput>

/**
 * Only the fields sent change; a blank optional field clears it. A TIN sent with kind person is
 * refused here; the service checks the saved kind too (BAD_REQUEST `tin_not_for_people`).
 */
export const updateVendorInput = z
  .strictObject({
    id,
    expectedVersion,
    kind: contactKind.optional(),
    name: contactName.optional(),
    roles: vendorRoles.optional(),
    trades: vendorTrades.optional(),
    phone: contactPhone,
    email: contactEmail,
    address: contactAddress,
    rcNumber: contactRcNumber,
    tin: contactTin,
    vatRegistered: z.boolean().optional(),
    paymentTerms,
  })
  .refine((v) => v.kind === undefined || tinAllowed(v.kind, v.tin), {
    path: ['tin'],
    message: TIN_FOR_PERSON_MESSAGE,
  })
export type UpdateVendorInput = z.input<typeof updateVendorInput>

export const listVendorsInput = paginationInput.extend({
  search: z.string().trim().max(120).optional(),
  role: vendorRole.optional(),
  /** A current registration expiring within 30 days, or one already expired. */
  registration: z.enum(['expiring', 'expired']).optional(),
  /** true: only archived vendors (the Archived chip). */
  archived: z.boolean().default(false),
})

export const vendorOptionsInput = paginationInput.extend({
  search: z.string().trim().max(120).optional(),
  /** The vendor's latest rate for each of these materials comes with each option. */
  materialIds: z.array(id).max(20).optional(),
})

const registrationText = (empty: string) =>
  z
    .string()
    .trim()
    .min(REGISTRATION_TEXT_MIN, { message: empty })
    .max(REGISTRATION_TEXT_MAX, { message: `Use ${REGISTRATION_TEXT_MAX} characters or fewer` })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })

export const addRegistrationInput = z
  .strictObject({
    vendorId: id,
    body: registrationBody,
    /** The body's name when it's *Other* (e.g. "NIOB"); ignored for the named bodies. */
    bodyOther: z.string().trim().max(REGISTRATION_TEXT_MAX).nullish(),
    number: registrationText('Enter the registration number'),
    /** Past dates are allowed (an expired certificate is still on record). */
    expiresOn: isoDate.refine((v) => v >= REGISTRATION_EXPIRY_FLOOR, {
      message: 'Enter the expiry date on the certificate',
    }),
    /** The caller's finished `vendor_certificate` upload. */
    certificateFileId: id,
  })
  .transform((v) => ({ ...v, bodyOther: v.body === 'other' ? (v.bodyOther ?? null) : null }))
  .refine(
    (v) =>
      v.body !== 'other' ||
      (v.bodyOther !== null &&
        v.bodyOther.length >= REGISTRATION_TEXT_MIN &&
        noHidden(v.bodyOther)),
    { path: ['bodyOther'], message: 'Name the body, e.g. NIOB' },
  )
export type AddRegistrationInput = z.input<typeof addRegistrationInput>

export const removeRegistrationInput = z.strictObject({
  id,
  reason: z
    .string()
    .trim()
    .min(3, { message: 'Say why, e.g. wrong certificate uploaded' })
    .max(300, { message: 'Use 300 characters or fewer' })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
})

export const certificateLinkInput = z.strictObject({
  registrationId: id,
  disposition: z.enum(['inline', 'attachment']),
})
export const certificateLinkOutput = z.object({ url: z.url(), expiresAt: z.iso.datetime() })

// Outputs -----------------------------------------------------------------------------------

const moneyText = z.string().regex(/^\d{1,12}\.\d{2}$/)
const percentText = z.string().regex(/^\d{1,3}\.\d$/)
const signedPercentText = z.string().regex(/^-?\d{1,6}\.\d$/)

/** A registration as the list and pickers show it: the current one closest to expiry. */
export const registrationSummary = z.object({
  id,
  body: registrationBody,
  bodyOther: z.string().nullable(),
  number: z.string(),
  expiresOn: isoDate,
  state: vendorRegistrationState,
})
export type RegistrationSummary = z.infer<typeof registrationSummary>

/**
 * Worked out from POs and deliveries in the viewer's scope, never stored. The three measures are
 * null under 3 POs ("Not enough history"), and each is null when nothing feeds it.
 */
export const vendorScorecard = z.object({
  basedOn: z.number().int().min(0),
  onTimePercent: percentText.nullable(),
  /** "+3.1% vs library": PO rates against the library rate captured at approval. */
  priceVsLibraryPercent: signedPercentText.nullable(),
  acceptedPercent: percentText.nullable(),
})
export type VendorScorecard = z.infer<typeof vendorScorecard>

export const vendorRow = z.object({
  id,
  name: z.string(),
  kind: contactKind,
  /** Only the vendor roles: other modules' roles aren't the vendor pages' to show. */
  roles: z.array(vendorRole),
  trades: z.array(vendorTrade),
  vatRegistered: z.boolean(),
  /** The current registration closest to expiry (expired first), or none. */
  registration: registrationSummary.nullable(),
  scorecard: vendorScorecard,
  /** Approved or partly received POs, and drafts waiting for approval, in the viewer's scope. */
  openPos: z.object({ count: z.number().int().min(0), total: moneyText }),
  archivedAt: z.iso.datetime().nullable(),
})
export type VendorRow = z.infer<typeof vendorRow>

export const vendorRegistration = registrationSummary.extend({
  /** The latest expiry for its body that isn't removed. */
  current: z.boolean(),
  certificateFileId: id,
  addedBy: z.object({ name: z.string() }),
  addedAt: z.iso.datetime(),
  removed: z.object({ reason: z.string(), byName: z.string(), at: z.iso.datetime() }).nullable(),
})
export type VendorRegistration = z.infer<typeof vendorRegistration>

export const vendorDetail = vendorRow.extend({
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  rcNumber: z.string().nullable(),
  tin: z.string().nullable(),
  paymentTerms: z.string().nullable(),
  /** Current ones first (by expiry), then past and removed ones, newest first. */
  registrations: z.array(vendorRegistration),
  /** The vendor's latest 10 POs on projects in the viewer's scope, newest first. */
  recentPos: z.array(poRow),
  version: z.number().int().min(1),
  can: z.object({ edit: z.boolean(), archive: z.boolean() }),
})
export type VendorDetail = z.infer<typeof vendorDetail>

export const vendorOption = z.object({
  id,
  name: z.string(),
  vatRegistered: z.boolean(),
  /** For the picker's "No TIN" warning; the number itself stays on the profile. */
  hasTin: z.boolean(),
  registration: registrationSummary.nullable(),
  scorecard: vendorScorecard,
  /** The vendor's latest live rate for each asked-for material it has priced. */
  latest: z.array(z.object({ materialId: id, rate: moneyText, rateOn: isoDate })),
})
export type VendorOption = z.infer<typeof vendorOption>
