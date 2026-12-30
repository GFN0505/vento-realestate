import { describe, expect, it } from 'vitest'
import { receiptDetail } from '../payments/receipts-schema'
import { reminderFacts } from '../payments/reminder-words'
import { statementSnapshot } from '../payments/statement-schema'
import {
  payLinkOutput,
  requeryInput,
  requeryOutput,
  retryEventsOutput,
  unmatchedInput,
  unmatchedList,
} from './money-schema'

const ID = '01936f2e-8a40-7c4e-9f0a-3b1c2d4e5f60'

const instructions = {
  accounts: [{ bankName: 'Wema Bank', accountName: 'Collections', accountNumber: '0123456789' }],
  narration: 'SUB-0142',
  missing: false,
}

const facts = {
  version: 1,
  wording: 'overdue',
  subscriptionNumber: 'SUB-0142',
  unitNumber: 'C-09',
  projectName: 'Victoria Gardens',
  companyName: 'Victoria Gardens Dev. Ltd',
  currency: 'NGN',
  rows: [
    { id: ID, label: 'Instalment 3', dueOn: '2026-12-01', owing: '2479167.00', status: 'overdue' },
  ],
  overdue: { amount: '2479167.00', since: '2026-12-01' },
  account: null,
  narration: 'SUB-0142',
}

describe('stored snapshots before slice 12', () => {
  it('still parse without a pay link, and parse with one', () => {
    const shape = statementSnapshot.shape.paymentInstructions
    expect(shape.parse(instructions)).toEqual(instructions)
    expect(
      shape.parse({ ...instructions, payUrl: 'https://realestate.ventoerp.com/pay/Xk3' }),
    ).toEqual(expect.objectContaining({ payUrl: 'https://realestate.ventoerp.com/pay/Xk3' }))
    expect(reminderFacts.parse(facts)).toEqual(facts)
    expect(reminderFacts.safeParse({ ...facts, payUrl: 'not a url' }).success).toBe(false)
  })
})

describe('the slice 12 contract', () => {
  it('pages Unmatched money in by reason and company', () => {
    expect(unmatchedInput.parse({ reason: 'sale_closed' })).toMatchObject({ page: 1 })
    expect(unmatchedInput.safeParse({ reason: 'guessed' }).success).toBe(false)
    expect(
      unmatchedList.parse({ items: [], page: 1, pageSize: 25, total: 0, naira: '0.00' }),
    ).toEqual({ items: [], page: 1, pageSize: 25, total: 0, naira: '0.00' })
  })

  it('answers a pay link or why there is none', () => {
    expect(payLinkOutput.parse({ url: 'https://x.test/pay/a' })).toEqual({
      url: 'https://x.test/pay/a',
    })
    expect(payLinkOutput.parse({ url: null, why: 'No email' })).toEqual({
      url: null,
      why: 'No email',
    })
  })

  it('takes a paid-on day for requery and answers asked or found', () => {
    expect(requeryInput.safeParse({ subscriptionId: ID, paidOn: '2026-12-30' }).success).toBe(true)
    expect(requeryInput.safeParse({ subscriptionId: ID, paidOn: '30/12/2026' }).success).toBe(false)
    expect(requeryOutput.parse({ status: 'asked' })).toEqual({ status: 'asked' })
    expect(requeryOutput.safeParse({ status: 'found', receipts: [] }).success).toBe(false)
    expect(retryEventsOutput.safeParse({ queued: 0 }).success).toBe(false)
  })

  it('names who recorded a receipt: a person or Paystack', () => {
    const recordedBy = receiptDetail.shape.recordedBy
    expect(recordedBy.parse('paystack')).toBe('paystack')
    expect(recordedBy.parse({ name: 'Tunde Ola' })).toEqual({ name: 'Tunde Ola' })
  })
})
