import { z } from 'zod'
import { approvalReason } from '../approvals/outcome'
import { currency, id, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import { savedStatementMapping } from '../statements/schema'
import { accountWaiting } from './account-approval'
import { bankByCode } from './banks'
import { accountTail } from './receipts-catalog'

// Collection accounts (payments plan §2, §5, spec *Collection accounts*): the bank accounts a
// company receives buyers' money into. Owned by the company; archived, never deleted. A Nigerian
// bank's number is a 10-digit NUBAN; a bank abroad takes 6–34 letters and digits (IBAN-sized).

/**
 * What a collection account is (Finance slice 11, decision 0061): a company's own bank account,
 * or a gateway, the company's Paystack balance (one per Paystack account, decision 0087). Fixed
 * at insert. A gateway has no number, is always NGN, never on letters, and no person edits it.
 */
export const COLLECTION_ACCOUNT_KINDS = ['bank', 'gateway'] as const
export const collectionAccountKind = z.enum(COLLECTION_ACCOUNT_KINDS)
export type CollectionAccountKind = z.infer<typeof collectionAccountKind>

/**
 * How every screen, document and audit label names an account: "Wema Bank ··6789" for a bank,
 * the gateway's own name ("Paystack · Victoria Gardens Dev. Ltd") for a gateway.
 */
export function collectionAccountLabel(a: {
  kind: CollectionAccountKind
  bankName: string
  accountName: string
  accountNumber: string | null
}): string {
  if (a.kind === 'gateway' || a.accountNumber === null) return a.accountName
  return `${a.bankName} ${accountTail(a.accountNumber)}`
}

/** "Paystack · Victoria Gardens Dev. Ltd", cut to the 80 characters an account name holds. */
export function gatewayAccountName(companyName: string): string {
  return `Paystack · ${companyName}`.slice(0, 80).trimEnd()
}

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
  /**
   * B7: the **Why?** for the Owner, asked only when the change is one buyers would see and a rule
   * sends it for approval (BAD_REQUEST `reason_required` otherwise).
   */
  reason: approvalReason.optional(),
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

/**
 * Restore (B7, coordinator answer 3): an account that was shown on letters comes back hidden and
 * asks the Owner to show it again, with the Why? a request needs.
 */
export const restoreCollectionAccountInput = z.strictObject({
  id,
  reason: approvalReason.optional(),
})

export const listCollectionAccountsInput = paginationInput.extend({
  entityId: id.optional(),
  currency: currency.optional(),
  /** Money-out pickers (refund payments) ask for banks only; Bank accounts lists both. */
  kind: collectionAccountKind.optional(),
  archived: z.boolean().default(false),
})

export const collectionAccountRow = z.object({
  id,
  entityId: id,
  entityName: z.string(),
  kind: collectionAccountKind,
  bankCode: z.string().nullable(),
  bankName: z.string(),
  accountName: z.string(),
  /** Null for a gateway only. */
  accountNumber: z.string().nullable(),
  currency,
  showOnLetters: z.boolean(),
  archived: z.boolean(),
  /** A receipt names it: the number, bank and currency are frozen. */
  inUse: z.boolean(),
  version: z.number().int(),
  /**
   * Finance slice 14: the statement columns last used on this bank account (headings and amount
   * style), so the next import maps itself. Null until a statement is imported.
   */
  statementMapping: savedStatementMapping.nullable(),
  /**
   * B7 (decision 0098): a change buyers would see, waiting for the Owner. The fields above stay
   * what buyers see until it's approved.
   */
  waiting: accountWaiting.nullable(),
  /**
   * B7: hidden because the Owner rejected showing it (or the request expired), so the row and the
   * sheet say "The account is saved but stays off letters." Optional: older fixtures parse.
   */
  declinedShow: z.boolean().optional(),
})
export type CollectionAccountRow = z.infer<typeof collectionAccountRow>

export const collectionAccountList = paginated(collectionAccountRow)

/** What saving answers: the account, and the toast when the change went for approval. */
export const collectionAccountSaved = collectionAccountRow.extend({
  /** "Sent to Olumide Bankole for approval"; absent when it took effect. */
  notice: z.string().optional(),
})
export type CollectionAccountSaved = z.infer<typeof collectionAccountSaved>
