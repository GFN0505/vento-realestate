import { z } from 'zod'
import { pendingApproval } from '../approvals/outcome'
import { currency } from '../common/schemas'

// Three ways to get paid B7 (decision 0098, owner 1 Jan 2027): a bank account buyers see changes
// only once the Owner approves. Shared so the sheet says "Needs the Owner's approval" by the same
// rule the server applies, and the row and the approval read the same words.

export const BANK_ACCOUNT_SHOW_ACTION = 'finance.bank_account.show' as const
/** The approval's record: one waiting request per bank account. */
export const BANK_ACCOUNT_SUBJECT = 'collection_account'
/** Preview only, for an account not added yet: the company it would belong to. */
export const BANK_ACCOUNT_COMPANY_SUBJECT = 'collection_account_company'

/** A bank account as buyers see it. */
export type ShownAccount = {
  bankName: string
  accountName: string
  accountNumber: string
  currency: string
  showOnLetters: boolean
  /** An archived account is on no document, whatever its fields say. */
  archived?: boolean
}

/**
 * `added` (new and shown), `changed` (a field buyers see), `shown` (*Show on letters* turned on),
 * `restored` (an archived account that was shown, restored: back in front of buyers, answer 3).
 */
export const SHOWN_CHANGES = ['added', 'changed', 'shown', 'restored'] as const
export type ShownChange = (typeof SHOWN_CHANGES)[number]

/**
 * What changed that buyers would see, or null (hidden before and after, turned off, or nothing
 * they see). Non-null is exactly what needs the Owner (B7) and what emails the owners (B1).
 */
export function shownChange(before: ShownAccount | null, after: ShownAccount): ShownChange | null {
  // Edited while archived: buyers see nothing until it's restored (review 7).
  if (!after.showOnLetters || after.archived) return null
  if (!before) return 'added'
  if (!before.showOnLetters) return 'shown'
  const moved =
    before.bankName.trim() !== after.bankName.trim() ||
    before.accountName.trim() !== after.accountName.trim() ||
    before.accountNumber.replace(/\s/g, '').toUpperCase() !==
      after.accountNumber.replace(/\s/g, '').toUpperCase() ||
    before.currency !== after.currency
  return moved ? 'changed' : null
}

/** The account's waiting change: who it waits for, and the account buyers would see. */
export const accountWaiting = pendingApproval.extend({
  change: z.enum(SHOWN_CHANGES),
  proposed: z.object({
    bankName: z.string(),
    accountName: z.string(),
    accountNumber: z.string(),
    currency,
  }),
})
export type AccountWaiting = z.infer<typeof accountWaiting>

/**
 * "Account number: changed (ends 6789 both times — check it in the app)" when two numbers share
 * their last four, so a masked email never reads as "no change" (security L2).
 */
export function maskedNumberChange(
  before: string,
  after: string,
): { before: string; after: string } {
  const tail = (v: string) => `··${v.slice(-4)}`
  if (before !== after && before.slice(-4) === after.slice(-4)) {
    return {
      before: tail(before),
      after: `changed (ends ${after.slice(-4)} both times — check it in the app)`,
    }
  }
  return { before: tail(before), after: tail(after) }
}

/** "Waiting for the Owner", or the step's roles when the rule names others ("Owner or Admin"). */
export function waitingForWords(waitingFor: string): string {
  return waitingFor === 'Owner' ? 'Waiting for the Owner' : `Waiting for ${waitingFor}`
}

export const BANK_ACCOUNT_COPY = {
  /** The sheet's footer, before saving, when the change needs approval. */
  needsOwner: "Needs the Owner's approval",
  needsOwnerDetail:
    'Letters, statements, reminders and the payment page keep the current details until then.',
  /** The sheet, when a request already waits and this change needs another. */
  alreadyWaiting:
    'A change to this account is already waiting for approval. Cancel it to ask for a different one.',
  /** The sheet, when an instant save would end the waiting request. */
  endsWaiting: 'Saving cancels the request waiting for the Owner.',
  /** Under the waiting banner: what buyers see meanwhile. */
  keepsCurrent: "Buyers keep seeing the current details until it's approved.",
  /** A new account the Owner rejected (or that expired): in the email, the row and the sheet. */
  rejectedNew: 'The account is saved but stays off letters.',
  stale: 'The account changed after this was asked. Ask again.',
  archived: 'Restore this account before you change it.',
  endedArchived: 'The account was archived, so this change ended.',
  endedEdited: 'The account was changed, so this request ended. Ask again if it’s still needed.',
} as const
