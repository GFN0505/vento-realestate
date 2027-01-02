import { z } from 'zod'
import { dueDateText } from '../payments/words'

// Turning Paystack off from Vento Real Estate's console (three ways to get paid, plan §9a; B6).
// Staff can turn off all Paystack for everyone, or stop one company. While off, nothing new is
// charged through Paystack; money already on its way is still recorded, and bank transfer to the
// company's own account keeps working.

/** The everyone switches: every company's Paystack (`all`), or Vento's own Paystack (`vento`, V4). */
export const PAYSTACK_SWITCH_SCOPES = ['all', 'vento'] as const
export type PaystackSwitchScope = (typeof PAYSTACK_SWITCH_SCOPES)[number]

/**
 * Whose Paystack account a connection uses. Every connection is `own` until Vento's Paystack (V4)
 * adds `vento`; the gates already take the kind so V4 only has to pass it.
 */
export type PaystackKind = 'own' | 'vento'

/** Why Paystack is paused for a company, as its Finance card says it. */
export const paystackPause = z.object({
  /** Everyone's Paystack is off, or this company was stopped by itself. */
  by: z.enum(['everyone', 'company']),
  /** The words Vento staff chose for customers (never their internal reason). */
  message: z.string(),
  since: z.iso.datetime(),
})
export type PaystackPause = z.infer<typeof paystackPause>

export const PAYSTACK_PAUSED_WORDS = {
  title: 'Paused by Vento Real Estate',
  /** The everyone switch's suggested words (plan §9a). */
  everyoneDefault: 'New card payments and new buyer accounts through Paystack are paused for now.',
  stillWorks:
    'Buyers see your bank account on the payment page, letters and statements, and bank transfers keep working. Money already on its way through Paystack is still recorded.',
  since: (isoDay: string) => `Since ${dueDateText(isoDay)}`,
  /** Staff's *Pay by transfer* line while paused (decision 4): still shown, never printed. */
  saleLine: 'Paused by Vento Real Estate — not on letters or the payment page',
  /** The sale page's "why no card link" line. */
  noCard: (company: string) =>
    `Vento Real Estate has paused Paystack for ${company}, so card payments aren't taken.`,
} as const
