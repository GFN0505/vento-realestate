import { z } from 'zod'
import { id, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import {
  buyerPhone,
  contactAddress,
  contactCity,
  contactCountry,
  contactEmail,
  contactKind,
  contactMatch,
  contactName,
  contactRcNumber,
  contactRole,
  contactSegment,
  contactTimeZone,
  MAX_MATCHES,
} from '../contacts/schema'
import { vendorTrade } from '../projects/vendors-schema'
import { KYC_FILTERS, KYC_STATUSES } from './kyc'

// Buyers and the Contacts directory (Sales slice 2 plan §4). A buyer is a contact with the buyer
// role and its buyer profile (decision 0036); its id everywhere is the contact's. Inputs are
// strict and their messages are the forms'.

export const kycStatus = z.enum(KYC_STATUSES)
export const kycFilter = z.enum(KYC_FILTERS)

export const CONTACT_LIST_SORTS = ['name', 'updated'] as const
export const BUYER_LIST_SORTS = ['name', 'since', 'updated'] as const
export const DUPLICATE_REASON_MIN = 3
export const DUPLICATE_REASON_MAX = 300

const sortDir = z.enum(['asc', 'desc'])
const search = z.string().trim().max(60, { message: 'Use 60 characters or fewer' }).optional()
const expectedVersion = z.number().int().min(1)

/** **Create anyway**: why, and the contacts it was shown (audited, never the phone or email). */
export const duplicateOverride = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(DUPLICATE_REASON_MIN, { message: 'Say why this is a different person or company' })
    .max(DUPLICATE_REASON_MAX, { message: `Use ${DUPLICATE_REASON_MAX} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
  // Empty when every match is one the viewer can't open: those count as seen (security M2).
  contactIds: z.array(id).max(MAX_MATCHES),
})
export type DuplicateOverride = z.infer<typeof duplicateOverride>

// Inputs ------------------------------------------------------------------------------------

export const listContactsInput = paginationInput.extend({
  q: search,
  role: contactRole.optional(),
  sort: z.enum(CONTACT_LIST_SORTS).default('name'),
  dir: sortDir.default('asc'),
})

export const contactActivityInput = paginationInput.extend({ id })

/** The duplicate check: at least one key; `excludeId` is the contact being edited. */
export const matchContactsInput = z
  .strictObject({
    phone: buyerPhone.optional(),
    email: contactEmail,
    rcNumber: contactRcNumber,
    excludeId: id.optional(),
  })
  .refine((v) => Boolean(v.phone || v.email || v.rcNumber), {
    message: 'Enter a phone number, email or RC number to check',
  })

export const listBuyersInput = paginationInput.extend({
  q: search,
  /** Needs Compliance view (BAD_REQUEST `kyc_not_visible` otherwise). */
  kyc: kycFilter.optional(),
  segment: contactSegment.optional(),
  /** true: only archived buyers (the Show archived toggle). */
  archived: z.boolean().default(false),
  sort: z.enum(BUYER_LIST_SORTS).default('name'),
  dir: sortDir.default('asc'),
})

/**
 * **Use {name}**: the buyer role on an existing contact. Only blanks are filled (owner answer
 * 13): a value the contact already has is kept, and the answer says which.
 */
export const useExistingBuyerInput = z.strictObject({
  contactId: id,
  email: contactEmail,
  country: contactCountry.optional(),
  city: contactCity,
  timeZone: contactTimeZone,
})

/** A new contact with the buyer role. */
export const newBuyerInput = z.strictObject({
  kind: contactKind,
  name: contactName,
  phone: buyerPhone,
  email: contactEmail,
  address: contactAddress,
  rcNumber: contactRcNumber,
  country: contactCountry,
  city: contactCity,
  timeZone: contactTimeZone,
  duplicateOverride: duplicateOverride.optional(),
})

export const createBuyerInput = z.union([useExistingBuyerInput, newBuyerInput])
export type CreateBuyerInput = z.input<typeof createBuyerInput>

/** Only the fields sent change; a blank optional one clears it. */
export const updateBuyerInput = z.strictObject({
  id,
  expectedVersion,
  name: contactName.optional(),
  phone: buyerPhone.optional(),
  email: contactEmail,
  address: contactAddress,
  rcNumber: contactRcNumber,
  country: contactCountry.optional(),
  city: contactCity,
  timeZone: contactTimeZone,
  duplicateOverride: duplicateOverride.optional(),
})
export type UpdateBuyerInput = z.input<typeof updateBuyerInput>

// Outputs -----------------------------------------------------------------------------------

export const contactRow = z.object({
  id,
  name: z.string(),
  kind: contactKind,
  /** Only the roles the viewer may see. */
  roles: z.array(contactRole),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  country: z.string().nullable(),
  segment: contactSegment.nullable(),
  updatedAt: z.iso.datetime(),
})
export type ContactRow = z.infer<typeof contactRow>

export const contactDetail = z.object({
  id,
  name: z.string(),
  kind: contactKind,
  roles: z.array(contactRole),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  rcNumber: z.string().nullable(),
  country: z.string().nullable(),
  city: z.string().nullable(),
  timeZone: z.string().nullable(),
  segment: contactSegment.nullable(),
  /** What the buyer sheet sends back as `expectedVersion`. */
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  buyer: z
    .object({
      since: z.iso.datetime(),
      archivedAt: z.iso.datetime().nullable(),
      can: z.object({ edit: z.boolean(), archive: z.boolean(), restore: z.boolean() }),
      /** "Lawal Electricals Ltd is also a vendor. Change its name and phone from Vendors." */
      sharedFieldsLocked: z.string().nullable(),
    })
    .nullable(),
  /** Only for people who can see vendors. */
  vendor: z
    .object({ trades: z.array(vendorTrade), archivedAt: z.iso.datetime().nullable() })
    .nullable(),
  can: z.object({ addBuyerRole: z.boolean() }),
})
export type ContactDetail = z.infer<typeof contactDetail>

/** Contact fields **Use {name}** left as they were because the contact already had them. */
export const KEPT_FIELDS = ['email', 'country', 'city', 'timeZone'] as const
export const createBuyerOutput = contactDetail.extend({ kept: z.array(z.enum(KEPT_FIELDS)) })

export const buyerRow = z.object({
  id,
  name: z.string(),
  kind: contactKind,
  phone: z.string().nullable(),
  email: z.string().nullable(),
  country: z.string().nullable(),
  segment: contactSegment.nullable(),
  since: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
  /** null without Compliance view. */
  kyc: z.object({ status: kycStatus, idExpired: z.boolean() }).nullable(),
})
export type BuyerRow = z.infer<typeof buyerRow>

export const buyerList = z.object({
  items: z.array(buyerRow),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  /** The KYC chips' counts over live buyers; null without Compliance view. */
  counts: z
    .object({
      notCollected: z.number().int(),
      pending: z.number().int(),
      verified: z.number().int(),
      flagged: z.number().int(),
    })
    .nullable(),
})

export const matchContactsOutput = z.object({ matches: z.array(contactMatch).max(MAX_MATCHES) })
