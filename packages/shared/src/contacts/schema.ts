import { z } from 'zod'
import { id } from '../common/schemas'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import { isCountryCode } from '../geo/countries'
import { normaliseRcNumber, normaliseTin } from '../organization/schema'
import {
  CONTACT_ADDRESS_MAX,
  CONTACT_CITY_MAX,
  CONTACT_CODE_MAX,
  CONTACT_EMAIL_MAX,
  CONTACT_KINDS,
  CONTACT_NAME_MAX,
  CONTACT_NAME_MIN,
  CONTACT_PHONE_MAX,
  CONTACT_ROLES,
  CONTACT_SEGMENTS,
  CONTACT_TIME_ZONE_MAX,
  TIME_ZONE_PATTERN,
  VENDOR_ROLES,
} from './catalog'
import { E164_PATTERN } from './phone'

// The fields every contact shares (decision 0036), with the form's words. Role modules extend
// `contactBase` with their own details (vendors: trades and payment terms).

export const contactKind = z.enum(CONTACT_KINDS, { message: 'Choose company or person' })
export const contactRole = z.enum(CONTACT_ROLES)
export const vendorRole = z.enum(VENDOR_ROLES)
export const contactSegment = z.enum(CONTACT_SEGMENTS)

const noHidden = (v: string) => !hasHiddenCharacters(v)

/** Optional one-line text: blank becomes null; undefined stays undefined (unchanged on edits). */
const optionalLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish()

export const contactName = z
  .string()
  .trim()
  .min(CONTACT_NAME_MIN, { message: 'Enter a name of at least 2 characters' })
  .max(CONTACT_NAME_MAX, { message: `Use ${CONTACT_NAME_MAX} characters or fewer` })
  .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })

export const contactPhone = optionalLine(CONTACT_PHONE_MAX).refine(
  (v) => v == null || /^\+?[0-9][0-9 ()-]{5,18}[0-9]$/.test(v),
  { message: 'Enter a phone number like 0803 123 4567' },
)

export const contactEmail = z
  .string()
  .trim()
  .max(CONTACT_EMAIL_MAX, { message: `Use ${CONTACT_EMAIL_MAX} characters or fewer` })
  .refine((v) => v === '' || z.email().safeParse(v).success, {
    message: 'Enter an email like sales@company.ng',
  })
  .transform((v) => (v === '' ? null : v.toLowerCase()))
  .nullish()

export const contactAddress = optionalLine(CONTACT_ADDRESS_MAX)

/** "1789234" or "rc-1789234" → "RC 1789234", so spacing can't dodge the duplicate check. */
export const contactRcNumber = optionalLine(CONTACT_CODE_MAX).transform((v) =>
  v == null ? v : normaliseRcNumber(v),
)

export const contactTin = optionalLine(CONTACT_CODE_MAX).transform((v) =>
  v == null ? v : normaliseTin(v),
)

/** The identity fields of a contact, as a form sends them. */
export const contactBase = z.object({
  kind: contactKind,
  name: contactName,
  phone: contactPhone,
  email: contactEmail,
  address: contactAddress,
  rcNumber: contactRcNumber,
  tin: contactTin,
  vatRegistered: z.boolean(),
})

// Buyers (Sales slice 2 plan §2): where a contact lives, and a phone with its country code.

/** "gb" or "GB" → "GB"; only countries on the list (geo/countries.ts). */
export const contactCountry = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine(isCountryCode, { message: 'Choose a country from the list' })

export const contactCity = optionalLine(CONTACT_CITY_MAX)

/** An IANA zone; the service checks it is one of the country's (geo/countries.ts). */
export const contactTimeZone = z
  .string()
  .trim()
  .max(CONTACT_TIME_ZONE_MAX, { message: 'Choose a time zone from the list' })
  .refine((v) => v === '' || TIME_ZONE_PATTERN.test(v), {
    message: 'Choose a time zone from the list',
  })
  .transform((v) => (v === '' ? null : v))
  .nullish()

/** A buyer's phone (WhatsApp) in E.164: the form joins the country code and national number. */
export const buyerPhone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .refine((v) => E164_PATTERN.test(v), {
    message: 'Enter the phone number with its country code, like +234 803 123 4567',
  })

// The duplicate check's answer (Sales slice 2 plan §2), here so the CONFLICT `possible_duplicate`
// error (common/errors.ts) can carry it without importing Sales.

export const MATCH_KEYS = ['phone', 'email', 'rc_number'] as const
export type MatchKey = (typeof MATCH_KEYS)[number]
/** Matches the duplicate check returns at most. */
export const MAX_MATCHES = 5

export const contactMatch = z.object({
  /** null when the viewer can't open the contact (security M2): only that someone matched. */
  id: id.nullable(),
  name: z.string().nullable(),
  kind: contactKind,
  matchedOn: z.array(z.enum(MATCH_KEYS)),
  /** Only the roles the viewer may see. */
  roles: z.array(contactRole),
  buyerSince: z.iso.datetime().nullable(),
  buyerArchived: z.boolean(),
  /** The viewer may open the contact (it has a role they can see). */
  canOpen: z.boolean(),
  /** An RC number match can't be created anyway: RC numbers are unique. */
  canCreateAnyway: z.boolean(),
})
export type ContactMatch = z.infer<typeof contactMatch>
