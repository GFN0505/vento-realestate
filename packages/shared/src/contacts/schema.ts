import { z } from 'zod'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import { normaliseRcNumber, normaliseTin } from '../organization/schema'
import {
  CONTACT_ADDRESS_MAX,
  CONTACT_CODE_MAX,
  CONTACT_EMAIL_MAX,
  CONTACT_KINDS,
  CONTACT_NAME_MAX,
  CONTACT_NAME_MIN,
  CONTACT_PHONE_MAX,
  CONTACT_ROLES,
  VENDOR_ROLES,
} from './catalog'

// The fields every contact shares (decision 0036), with the form's words. Role modules extend
// `contactBase` with their own details (vendors: trades and payment terms).

export const contactKind = z.enum(CONTACT_KINDS, { message: 'Choose company or person' })
export const contactRole = z.enum(CONTACT_ROLES)
export const vendorRole = z.enum(VENDOR_ROLES)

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
