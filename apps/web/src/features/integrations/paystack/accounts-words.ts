import { VIRTUAL_ACCOUNT_FAILURE_WORDS, type VirtualAccountFailure } from '@vento/shared'
import type { AccountsChip } from './paystack-search'

// The buyers' accounts panel's words (plan §7). Failure reasons are the API's words.

export const ACCOUNTS_CHIPS: readonly { value: AccountsChip; label: string }[] = [
  { value: 'failed', label: 'Need attention' },
  { value: 'pending', label: 'Being set up' },
  { value: 'active', label: 'Have one' },
]

/** The chip's empty list, in a sentence. */
export function accountsEmpty(status: AccountsChip): string {
  if (status === 'failed') return 'No buyer needs attention.'
  if (status === 'pending') return 'No buyer is waiting for an account.'
  return 'No buyer has their own account yet.'
}

/** **Show** opens the chip that has buyers in it: who needs attention, then being set up. */
export function firstChip(counts: { failed: number; pending: number }): AccountsChip {
  if (counts.failed > 0) return 'failed'
  if (counts.pending > 0) return 'pending'
  return 'active'
}

/**
 * The fix beside a reason: the contact's edit sheet ("Add phone"), with `ask` for someone who
 * can't edit contacts ("Ask Sales to add a phone number."); or only Try again.
 */
export type Fix = { kind: 'contact'; label: string; ask: string } | { kind: 'retry' }

export function fixOf(code: VirtualAccountFailure): Fix {
  switch (VIRTUAL_ACCOUNT_FAILURE_WORDS[code].fix) {
    case 'add_phone':
      return { kind: 'contact', label: 'Add phone', ask: 'Ask Sales to add a phone number.' }
    case 'add_email':
      return { kind: 'contact', label: 'Add email', ask: 'Ask Sales to add an email address.' }
    case 'edit_contact':
      return code === 'name_incomplete'
        ? { kind: 'contact', label: 'Edit contact', ask: 'Ask Sales to add the full name.' }
        : { kind: 'contact', label: 'Edit contact', ask: 'Ask Sales to give them their own email.' }
    default:
      return { kind: 'retry' }
  }
}

/** The panel while Vento Real Estate has Paystack paused (B6, U13): nothing to retry yet. */
export const ACCOUNTS_PAUSED =
  "Paused by Vento Real Estate. Accounts are set up when it's turned back on."
