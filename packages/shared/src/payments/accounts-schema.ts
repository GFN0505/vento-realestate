import { z } from 'zod'
import { currency, id, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import { bankByCode } from './banks'

// Collection accounts (payments plan §2, §5, spec *Collection accounts*): the bank accounts a
// company receives buyers' money into. Owned by the company; archived, never deleted. A Nigerian
// bank's number is a 10-digit NUBAN; a bank abroad takes 6–34 letters and digits (IBAN-sized).

const name = (label: string) =>
  z
    .string()
    .trim()
    .min(2, { message: `Enter the ${label}` })
    .max(80, { message: `Keep the ${label} under 80 characters` })
    .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE })

/** Spaces typed between groups are dropped; letters of an IBAN go upper case. */
const accountNumber = z
  .string()
  .transform((v) => v.replace(/\s/g, '').toUpperCase())
  .pipe(z.string().min(1, { message: 'Enter the account number' }).max(34))

export const NUBAN_MESSAGE = 'A Nigerian account number has 10 digits.'
export const FOREIGN_ACCOUNT_MESSAGE = 'Enter 6 to 34 letters and digits, like an IBAN.'

const accountFields = z.strictObject({
  entityId: id,
  /** A bank from NIGERIAN_BANKS, or null for a bank abroad (typed name). */
  bankCode: z
    .string()
    .regex(/^\d{3}$/)
    .nullable(),
  bankName: name('bank name'),
  accountName: name('account name'),
  accountNumber,
  currency,
  showOnLetters: z.boolean().default(true),
})

type AccountFields = z.output<typeof accountFields>

function checkAccount(v: AccountFields, ctx: z.RefinementCtx) {
  if (v.bankCode !== null && !bankByCode(v.bankCode)) {
    ctx.addIssue({ code: 'custom', path: ['bankCode'], message: 'Pick a bank from the list' })
  }
  const nuban = /^\d{10}$/.test(v.accountNumber)
  const foreign = /^[A-Z0-9]{6,34}$/.test(v.accountNumber)
  if (v.bankCode !== null ? !nuban : !foreign) {
    ctx.addIssue({
      code: 'custom',
      path: ['accountNumber'],
      message: v.bankCode !== null ? NUBAN_MESSAGE : FOREIGN_ACCOUNT_MESSAGE,
    })
  }
}

export const createCollectionAccountInput = accountFields.superRefine(checkAccount)
export type CreateCollectionAccountInput = z.input<typeof createCollectionAccountInput>

export const updateCollectionAccountInput = accountFields
  .extend({ id, expectedVersion: z.number().int().min(1) })
  .superRefine(checkAccount)

export const collectionAccountById = z.strictObject({ id })

export const listCollectionAccountsInput = paginationInput.extend({
  entityId: id.optional(),
  currency: currency.optional(),
  archived: z.boolean().default(false),
})

export const collectionAccountRow = z.object({
  id,
  entityId: id,
  entityName: z.string(),
  bankCode: z.string().nullable(),
  bankName: z.string(),
  accountName: z.string(),
  accountNumber: z.string(),
  currency,
  showOnLetters: z.boolean(),
  archived: z.boolean(),
  /** A receipt names it: the number, bank and currency are frozen. */
  inUse: z.boolean(),
  version: z.number().int(),
})
export type CollectionAccountRow = z.infer<typeof collectionAccountRow>

export const collectionAccountList = paginated(collectionAccountRow)
