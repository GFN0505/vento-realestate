import { describe, expect, it } from 'vitest'
import { moneyText } from '../payments/words'
import { UNMATCHED_REASONS, type UnmatchedReason } from './money-schema'
import {
  noVirtualAccountMessage,
  PAY_LINK_WHY,
  paidOnBeforeSaleMessage,
  paidText,
  requeryFoundMessage,
  requeryTooSoonMessage,
  stuckPaymentsMessage,
  UNMATCHED_REASON_LABELS,
  type UnmatchedFacts,
  unmatchedQueueMessage,
  unmatchedReasonWords,
  unmatchedWhatToDo,
} from './money-words'

const facts = (reason: UnmatchedReason, o: Partial<UnmatchedFacts> = {}): UnmatchedFacts => ({
  reason,
  receivedOn: '2026-10-28',
  amount: '3100000.00',
  currency: 'NGN',
  buyerName: 'Adaeze Okonkwo',
  sale: null,
  postedOn: null,
  ...o,
})

describe('Unmatched money in words', () => {
  it('has a label, a reason line and what to do for every reason, none naming an entity', () => {
    for (const reason of UNMATCHED_REASONS) {
      const words = [
        UNMATCHED_REASON_LABELS[reason],
        unmatchedReasonWords(facts(reason)),
        unmatchedWhatToDo(facts(reason)),
      ]
      for (const w of words) {
        expect(w.length).toBeGreaterThan(5)
        expect(w).not.toMatch(/entity|undefined|null/i)
      }
    }
  })

  it('names the cancelled sale and the day it ended', () => {
    const f = facts('sale_closed', {
      sale: { number: 'SUB-0098', status: 'cancelled', endedOn: '2026-12-12' },
    })
    expect(unmatchedReasonWords(f)).toBe('SUB-0098 was cancelled')
    expect(unmatchedWhatToDo(f)).toBe(
      "SUB-0098 was cancelled on 12 Dec 2026. Matching this to another sale comes with the next Finance update; until then it's held in suspense.",
    )
  })

  it('says which month is locked and when the money is held from', () => {
    const f = facts('books_locked', { postedOn: '2026-11-01' })
    expect(unmatchedReasonWords(f)).toBe('October 2026 is locked')
    expect(unmatchedWhatToDo(f)).toBe(
      "Paid on 28 Oct 2026, and October 2026 is locked. It's held in suspense from 1 Nov 2026.",
    )
  })

  it('names a currency Vento keeps no books in by its code', () => {
    expect(paidText('1000.00', 'GHS')).toBe('GHS 1,000.00')
    expect(paidText('100.00', 'USD')).toBe(moneyText('100.00', 'USD'))
    const f = facts('currency_not_ngn', { amount: '1000.00', currency: 'GHS' })
    expect(unmatchedReasonWords(f)).toBe('Paid in GHS')
    expect(unmatchedWhatToDo(f)).toContain('Paystack took GHS 1,000.00.')
  })

  it('tells Finance to refund foreign currency in Paystack', () => {
    const f = facts('currency_not_ngn', { amount: '100.00', currency: 'USD' })
    expect(unmatchedReasonWords(f)).toBe('Paid in USD')
    expect(unmatchedWhatToDo(f)).toBe(
      'Paystack took $100.00. Vento Real Estate takes naira only through Paystack. Refund it in Paystack.',
    )
  })

  it('says money paid on or before the start belongs in the opening balances', () => {
    expect(unmatchedWhatToDo(facts('before_books_start'))).toBe(
      'Paid on 28 Oct 2026, on or before the day the books start, so it belongs in the opening balances, not suspense. Matching it to a buyer comes with the next Finance update.',
    )
  })

  it('says a covered row is in the opening balances, not suspense', () => {
    const words = unmatchedWhatToDo(facts('unknown_account', { inOpening: true }))
    expect(words).toContain("It's in the opening balances already, so nothing is held in suspense.")
    expect(words).not.toContain("until then it's held in suspense")
  })

  it('names a payment link that disagrees with the reference', () => {
    const f = facts('checkout_mismatch')
    expect(UNMATCHED_REASON_LABELS.checkout_mismatch).toBe('Payment link differs')
    expect(unmatchedReasonWords(f)).toBe("The payment link and Paystack's details don't match")
    expect(unmatchedWhatToDo(f)).toContain('so nothing was guessed. Check it in Paystack.')
  })
})

describe('refusals and lines', () => {
  it('reads as the plan writes them', () => {
    expect(noVirtualAccountMessage('Adaeze Okonkwo', 'Victoria Gardens Dev. Ltd')).toBe(
      'Adaeze Okonkwo has no account at Paystack for Victoria Gardens Dev. Ltd.',
    )
    expect(requeryTooSoonMessage('14:32')).toBe(
      'Paystack can be asked once every 10 minutes. Try again at 14:32.',
    )
    expect(requeryFoundMessage(['RCT-0211'])).toBe('Found it: RCT-0211 recorded.')
    expect(paidOnBeforeSaleMessage('SUB-0142', '2026-12-01')).toBe(
      'That date is before SUB-0142 was created (1 Dec 2026).',
    )
    expect(PAY_LINK_WHY.noEmail('Adaeze')).toBe("No email for Adaeze, so card links can't be sent.")
    expect(stuckPaymentsMessage(1)).toBe("1 payment couldn't be checked with Paystack")
    expect(stuckPaymentsMessage(2)).toBe("2 payments couldn't be checked with Paystack")
    expect(unmatchedQueueMessage(2, '3100000.00')).toBe(
      '2 payments in Unmatched money in · ₦3,100,000.00',
    )
  })

  it('stops at the count when none of the money is in naira', () => {
    expect(unmatchedQueueMessage(1, '0.00')).toBe('1 payment in Unmatched money in')
  })
})
