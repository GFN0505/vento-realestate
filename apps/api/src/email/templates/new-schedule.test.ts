import { findBareVento, LETTER_PAYMENTS_MISSING, type StatementSnapshot } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { statementFixture } from '@/test/letter-snapshots'
import { tippingOffIn } from '@/test/tipping-off'
import { newScheduleEmail } from './new-schedule'
import { rescheduleNotEmailedEmail } from './reschedule-not-emailed'

// The new-schedule email to the buyer (Sales slice 8 plan §8): the spec's *UI copy* words with
// exact figures, the naira and the diaspora variant (from the statement's currency and account),
// the safety line, the developer's brand only (decision 0045), and never a word about a review.

/** Tunde's C-09 (spec *UI copy*, Email to buyer): ₦29,400,000.00 over 12 months from 1 Feb 2027. */
function tunde(): StatementSnapshot {
  const s = statementFixture()
  return {
    ...s,
    paymentInstructions: {
      accounts: [
        {
          bankName: 'Zenith Bank',
          accountName: 'Lekki Pearl Estates Ltd',
          accountNumber: '1012345678',
        },
      ],
      narration:
        'Payment reference: SUB0098Y. Put it in the narration, so we can find your payment.',
      missing: false,
      reference: 'SUB0098Y',
      amountToSend: '2450000.00',
    },
  }
}

const TUNDE_TOTALS = {
  balance: '29400000.00',
  months: 12,
  regular: '2450000.00',
  firstDueOn: '2027-02-01',
  last: '2450000.00',
  lastDueOn: '2028-01-01',
}

/** Chidi's B-02 (spec *UI copy*, Email, diaspora): £19,600.00 over 9 months from 14 Jun 2027. */
function chidi(): StatementSnapshot {
  const s = statementFixture()
  return {
    ...s,
    subscriptionNumber: 'SUB-0143',
    buyer: { name: 'Chidi Eze', address: null },
    unit: { number: 'B-02' },
    project: { name: 'Parkview Residences', location: 'Lekki, Lagos' },
    company: { ...s.company, name: 'Parkview Residences SPV Ltd' },
    currency: 'GBP',
    fx: { rate: '1960.000000', source: 'cbn_official', date: '2026-12-01' },
    paymentInstructions: {
      accounts: [
        {
          bankName: 'Access Bank',
          accountName: 'Parkview Residences SPV Ltd',
          accountNumber: '1234567890',
        },
      ],
      narration:
        'Payment reference: SUB0143M. Put it in the narration, so we can find your payment.',
      missing: false,
      reference: 'SUB0143M',
      amountToSend: '2178.00',
    },
  }
}

const CHIDI_TOTALS = {
  balance: '19600.00',
  months: 9,
  regular: '2178.00',
  firstDueOn: '2027-06-14',
  last: '2176.00',
  lastDueOn: '2028-02-14',
}

const lines = (text: string) => text.split('\n').filter(Boolean)

describe('new-schedule email', () => {
  it('tells a naira buyer the new schedule, the amount to send, the account and the reference', () => {
    const email = newScheduleEmail({ statement: tunde(), totals: TUNDE_TOTALS, callName: 'Tunde' })
    expect(email.subject).toBe('Adeyemi Homes: your new payment schedule for Unit C-09')
    expect(lines(email.text).slice(0, 5)).toEqual([
      'Hello Tunde, as agreed, your balance of ₦29,400,000.00 for Unit C-09, Lekki Pearl is now 12 monthly payments of ₦2,450,000.00 from 1 Feb 2027.',
      "The last payment is ₦2,450,000.00 on 1 Jan 2028. Payments you've already made are unchanged.",
      'Pay ₦2,450,000.00 to Zenith Bank 1012345678 (Lekki Pearl Estates Ltd). Payment reference: SUB0098Y.',
      'Your statement of account with the full schedule is attached.',
      'We will never ask you to pay into a new account by email.',
    ])
    expect(email.html).toContain('New payment schedule · SUB-0098')
  })

  it('tells a pound buyer to pay by foreign transfer, in pounds, to the pound account', () => {
    const email = newScheduleEmail({ statement: chidi(), totals: CHIDI_TOTALS, callName: 'Chidi' })
    expect(email.subject).toBe('Adeyemi Homes: your new payment schedule for Unit B-02')
    expect(lines(email.text).slice(0, 3)).toEqual([
      'Hello Chidi, as agreed, your balance of £19,600.00 for Unit B-02, Parkview Residences is now 9 monthly payments of £2,178.00 from 14 Jun 2027.',
      // Owner question (recommended yes): the "unchanged" sentence goes to diaspora buyers too.
      "The last payment is £2,176.00 on 14 Feb 2028. Payments you've already made are unchanged.",
      'Pay £2,178.00 by foreign transfer to Access Bank GBP 1234567890 (Parkview Residences SPV Ltd). Payment reference: SUB0143M.',
    ])
    expect(email.text).not.toContain('₦')
  })

  it('draws a statement without a payment reference in the words used before B1', () => {
    const s = tunde()
    const { reference: _r, amountToSend: _a, ...before } = s.paymentInstructions
    const statement = {
      ...s,
      paymentInstructions: { ...before, narration: 'Use SUB-0098 as the narration.' },
    }
    const email = newScheduleEmail({ statement, totals: TUNDE_TOTALS, callName: 'Tunde' })
    expect(lines(email.text)[2]).toBe(
      'Pay to Zenith Bank 1012345678 (Lekki Pearl Estates Ltd), narration SUB-0098.',
    )
  })

  it('says payment details will follow when the company has no account in the plan’s currency', () => {
    const s = tunde()
    const email = newScheduleEmail({
      statement: { ...s, paymentInstructions: { accounts: [], narration: '', missing: true } },
      totals: TUNDE_TOTALS,
      callName: 'Tunde',
    })
    expect(lines(email.text)[2]).toBe(LETTER_PAYMENTS_MISSING)
  })

  it('carries only the developer’s brand and no word about a review', () => {
    for (const [s, t] of [
      [tunde(), TUNDE_TOTALS],
      [chidi(), CHIDI_TOTALS],
    ] as const) {
      const email = newScheduleEmail({ statement: s, totals: t, callName: 'Ada' })
      const all = `${email.subject}\n${email.text}\n${email.html}`
      expect(all).not.toMatch(/Vento Real Estate|REAL ESTATE/i)
      expect(findBareVento(all)).toEqual([])
      expect(tippingOffIn(all)).toEqual([])
      expect(email.text).toContain(s.company.name)
    }
  })

  it('escapes the buyer’s name in the HTML', () => {
    const email = newScheduleEmail({
      statement: tunde(),
      totals: TUNDE_TOTALS,
      callName: '<b>Ada</b>',
    })
    expect(email.html).not.toContain('<b>Ada</b>')
    expect(email.html).toContain('&lt;b&gt;Ada&lt;/b&gt;')
  })
})

describe('reschedule not-emailed email (to whoever asked)', () => {
  it('says the send failed, or that the buyer has no email, and what to do next', () => {
    const failed = rescheduleNotEmailedEmail({
      reason: 'failed',
      callName: 'Adaeze',
      subscriptionRef: 'SUB-0098',
      url: 'http://x/sales/subscriptions/1',
    })
    expect(failed.subject).toBe('SUB-0098: new schedule not emailed to Adaeze')
    expect(failed.text).toContain(
      "The new schedule wasn't emailed to Adaeze. Email the statement from the sale.",
    )
    const none = rescheduleNotEmailedEmail({
      reason: 'no_email',
      callName: 'Adaeze',
      subscriptionRef: 'SUB-0098',
      url: 'http://x/sales/subscriptions/1',
    })
    expect(none.subject).toBe('SUB-0098: Adaeze has no email')
    expect(none.text).toContain('Adaeze has no email. Share the statement from the sale.')
    expect(tippingOffIn(`${failed.text}\n${none.text}`)).toEqual([])
  })
})
