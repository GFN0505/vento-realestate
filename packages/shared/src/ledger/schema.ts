import { z } from 'zod'
import { currency, id, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import {
  ACCOUNT_CLASSES,
  ACCOUNT_SUBTYPE_CLASS,
  ACCOUNT_SUBTYPES,
  CLASS_OF_FIRST_DIGIT,
  LEDGER_DIMENSIONS,
  POSTING_ROLES,
} from './enums'

// The Chart of accounts contract (Finance slice 2 plan §4). One chart per organization, switched
// on per company; codes show on this page only (decision 0059).

export const accountClass = z.enum(ACCOUNT_CLASSES)
export const accountSubtype = z.enum(ACCOUNT_SUBTYPES)
export const postingRole = z.enum(POSTING_ROLES)

export const accountRow = z.object({
  id,
  code: z.string(),
  name: z.string(),
  class: accountClass,
  subtype: accountSubtype,
  parentId: id.nullable(),
  isControl: z.boolean(),
  /** Its parent is a control account, so Vento Real Estate posts it the same way. */
  underControl: z.boolean(),
  /** What every line on it must name (a project, a sale, a bank account). */
  requiredDimensions: z.array(z.enum(LEDGER_DIMENSIONS)),
  revalues: z.boolean(),
  currency: currency.nullable(),
  /** A bank account's own ledger account (1100-01): its bank account, "Wema Bank ··6789". */
  bankAccount: z
    .object({
      id,
      entityId: id,
      label: z.string(),
      /** A Paystack gateway's clearing child (1180-01): opening balances type its balance. */
      gateway: z.boolean(),
    })
    .nullable(),
  /** What Vento Real Estate posts here ("Used for buyer money held"). */
  roles: z.array(postingRole),
  /**
   * Companies where the account is switched off, only those in the viewer's scope (and the one
   * chosen). Accounts are on everywhere by default; a bank account's own is on in its company only.
   */
  off: z.array(id),
  archived: z.boolean(),
  hasLines: z.boolean(),
  version: z.number().int(),
})
export type AccountRow = z.infer<typeof accountRow>

export const chartShow = z.enum(['active', 'archived', 'all'])

/** The shared page size cap (100, the default here): the template's chart fits on one page. */
export const listChartInput = paginationInput.extend({
  pageSize: z.coerce.number().int().min(1).max(100).default(100),
  entityId: id.optional(),
  q: z.string().trim().max(60).optional(),
  class: accountClass.optional(),
  show: chartShow.default('active'),
})
export type ListChartInput = z.input<typeof listChartInput>

export const chartList = paginated(accountRow).extend({
  templateVersion: z.number().int(),
  /** True once: the call that copied the template ("Your chart is ready…"). */
  setUpNow: z.boolean(),
  /** For the Active and Archived chips, with the search and class applied. */
  counts: z.object({ active: z.number().int().min(0), archived: z.number().int().min(0) }),
})
export type ChartList = z.infer<typeof chartList>

const accountName = z
  .string()
  .trim()
  .min(2, { message: 'Enter the account name' })
  .max(80, { message: 'Keep the name under 80 characters' })
  .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE })

/** Four digits, 1 to 8 first. Suffixed codes (1100-01) belong to bank accounts. */
const newCode = z
  .string()
  .trim()
  .regex(/^[0-9]{4}$/, { message: 'Enter a 4-digit code, like 6150' })
  .refine((v) => CLASS_OF_FIRST_DIGIT[v.slice(0, 1)] !== undefined, {
    message: 'Codes start with 1 to 8',
  })

const version = z.number().int().min(1)

export const createAccountInput = z
  .strictObject({ code: newCode, name: accountName, class: accountClass, subtype: accountSubtype })
  .refine((v) => ACCOUNT_SUBTYPE_CLASS[v.subtype] === v.class, {
    path: ['subtype'],
    message: 'Pick a type in this class',
  })
export type CreateAccountInput = z.input<typeof createAccountInput>

export const renameAccountInput = z.strictObject({ id, name: accountName, version })
export const archiveAccountInput = z.strictObject({ id, version })
export const restoreAccountInput = archiveAccountInput
export const switchAccountInput = z.strictObject({ id, entityId: id, on: z.boolean() })
