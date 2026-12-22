import type { Currency } from '../common/schemas'
import { possessive } from '../common/text'
import { ENCUMBRANCE_LABELS, ENCUMBRANCE_WORDS, type EncumbranceType } from '../land/encumbrance'
import { dueDateText, moneyText } from '../payments/words'
import type { AllocationNotReadyReason } from './catalog'

// Why a sale isn't ready for allocation, in words (plan §6). The server's refusal and the web's
// disabled-button line both come from here, so they always read the same.

/** What each reason's copy needs; only what the reader may see (no ID date without Compliance). */
export type AllocationReasonFacts =
  | { reason: 'not_sold' }
  | { reason: 'allocated'; unitNumber: string }
  | {
      reason: 'below_threshold'
      clearedPercentPaid: number
      thresholdPercent: number
      /**
       * Cash is held for AML review: the % then says "cleared", since the payment plan's
       * received % beside it counts the held cash.
       */
      held: boolean
    }
  | { reason: 'held_cash'; held: string; currency: Currency }
  | {
      reason: 'kyc'
      need: 'not_verified' | 'id_expired' | 'source_of_funds'
      buyerName: string
      /** "Chidi" for a person; a company's full name. */
      callName: string
      /** Null without Compliance view: the date isn't shown. */
      idExpiresOn: string | null
    }
  | { reason: 'overdue'; amount: string; currency: Currency; since: string }
  | {
      reason: 'blocked'
      encumbranceType: EncumbranceType
      /** Null when the viewer can't see the parcel. */
      parcelName: string | null
      projectName: string
    }
  | { reason: 'terms_placeholder'; projectName: string }
  | { reason: 'closed'; name: string }

// Every reason has its facts, and nothing else does (either missing fails to compile).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
export const ALLOCATION_REASONS_COVERED: Same<
  AllocationReasonFacts['reason'],
  AllocationNotReadyReason
> = true

function kycWords(f: Extract<AllocationReasonFacts, { reason: 'kyc' }>): string {
  switch (f.need) {
    case 'id_expired':
      return f.idExpiresOn
        ? `${possessive(f.callName)} ID expired on ${dueDateText(f.idExpiresOn)}. Add the new one.`
        : `${possessive(f.callName)} ID has expired. Add the new one.`
    case 'source_of_funds':
      return `Add ${possessive(f.callName)} source of funds first.`
    default:
      return `Verify ${possessive(f.buyerName)} KYC first.`
  }
}

/** "38% paid · allocation from 50%", "A-14 is already allocated."… */
export function allocationReason(f: AllocationReasonFacts): string {
  switch (f.reason) {
    case 'not_sold':
      return 'Only sold units can be allocated.'
    case 'allocated':
      return `${f.unitNumber} is already allocated.`
    case 'below_threshold':
      return `${f.clearedPercentPaid}% ${f.held ? 'cleared' : 'paid'} · allocation from ${f.thresholdPercent}%`
    case 'held_cash':
      return `${moneyText(f.held, f.currency)} is held for AML review. It counts once cleared.`
    case 'kyc':
      return kycWords(f)
    case 'overdue':
      return `${moneyText(f.amount, f.currency)} overdue since ${dueDateText(f.since)}. Allocation waits until it's paid.`
    case 'blocked':
      return f.parcelName
        ? `${ENCUMBRANCE_LABELS[f.encumbranceType]} on ${f.parcelName} blocks allocation on ${f.projectName}. Ask Land & legal.`
        : `A ${ENCUMBRANCE_WORDS[f.encumbranceType]} on its land blocks allocation on ${f.projectName}. Ask Land & legal.`
    case 'terms_placeholder':
      return `Set ${possessive(f.projectName)} letter terms first. Allocation letters go to buyers.`
    case 'closed':
      return `${f.name} is archived, so nothing is allocated on it.`
  }
}
