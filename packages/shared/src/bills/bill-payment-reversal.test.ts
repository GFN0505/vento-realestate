import { describe, expect, it } from 'vitest'
import { APPROVAL_ACTIONS } from '../approvals/catalog'
import { waitingRemittanceTail, waitingReversalTail } from '../ledger/close-words'
import { waitingJournal } from '../ledger/month-lock'
import { reverseBillPaymentInput } from './bill-payment-schema'
import {
  billPaymentReversalEntryDescription,
  paymentReversalTitle,
  paymentReversedMessage,
  paymentReversedNotice,
  replayedReversedNotice,
  reversalPendingMessage,
} from './bill-payment-words'
import { billEvent } from './schema'

// Finance slice 9 PR 3 (decision 0084): reversing a bill payment through approval.

const ID = '01936f1e-8b2a-7c3d-9e4f-000000000001'
const input = { paymentId: ID, billVersion: 4, reason: 'Paid against the wrong bill.' }

describe('reverseBillPaymentInput', () => {
  it('takes the payment, the bill version and a trimmed reason', () => {
    expect(reverseBillPaymentInput.parse({ ...input, reason: '  Wrong bill.  ' }).reason).toBe(
      'Wrong bill.',
    )
  })

  it('refuses a short or long reason, a version of 0 and extra keys', () => {
    const fails = [
      { ...input, reason: 'no' },
      { ...input, reason: 'x'.repeat(301) },
      { ...input, billVersion: 0 },
      { ...input, amount: '10.00' },
    ]
    for (const bad of fails) expect(reverseBillPaymentInput.safeParse(bad).success).toBe(false)
    const short = reverseBillPaymentInput.safeParse({ ...input, reason: 'no' })
    expect(short.error?.issues[0]?.message).toBe('Say why in at least 3 characters')
  })
})

describe('the reversal words', () => {
  it('names the payment by its day and bill', () => {
    expect(paymentReversalTitle('BILL-0001', 'BUA Distributors Ltd', '2026-12-20')).toBe(
      'Reverse the 20 Dec 2026 payment on BILL-0001 · BUA Distributors Ltd',
    )
    expect(paymentReversedMessage('BILL-0001', '2026-12-20')).toBe(
      'The 20 Dec 2026 payment on BILL-0001 is already reversed.',
    )
    expect(reversalPendingMessage('BILL-0001', '2026-12-20')).toMatch(/already waiting/)
    expect(paymentReversedNotice('BILL-0001', 'JE-0231', 'JE-0224')).toBe(
      'Payment on BILL-0001 reversed · JE-0231 reverses JE-0224',
    )
  })

  it('answers a replayed payment that was since reversed without saying it was paid', () => {
    expect(replayedReversedNotice('BILL-0001', '2026-12-29')).toBe(
      'This payment on BILL-0001 was reversed on 29 Dec 2026. Nothing was paid again.',
    )
  })

  it("describes the mirror entry with the bank's reference when there is one", () => {
    expect(billPaymentReversalEntryDescription('BILL-0001', 'BUA', '0045219877')).toBe(
      'Reversal of payment on BILL-0001 · BUA · ref 0045219877',
    )
    expect(billPaymentReversalEntryDescription('BILL-0001', 'BUA', null)).toBe(
      'Reversal of payment on BILL-0001 · BUA',
    )
  })

  it('the lock list says it posts when approved, not in the payment’s month', () => {
    expect(waitingReversalTail('2026-11-12')).toBe(
      "· a reversal of its 12 Nov payment is waiting for approval. It posts on the day it's approved, not in November 2026.",
    )
    expect(waitingRemittanceTail('2026-11-15')).toBe(
      "· paid 15 Nov. It posts on the day it's approved, not in November 2026.",
    )
    const row = { kind: 'payment_reversal', on: '2026-12-12', description: 'x', requestId: ID }
    expect(waitingJournal.safeParse({ ...row, draftId: null, entryId: null }).success).toBe(true)
  })
})

describe('the catalog and history', () => {
  it('reversing a bill payment is refused without a rule or another approver', () => {
    expect(APPROVAL_ACTIONS['finance.bill_payment.reverse']).toMatchObject({
      module: 'finance',
      feature: 'finance.vendor_bills',
      companyLevel: true,
      hasAmount: true,
      whenNoApprover: 'refuse',
      whenNoRule: 'refuse',
      defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
    })
  })

  it('the history carries how a reversal ended and the amount', () => {
    const e = { by: 'Aisha', at: '2026-12-29T10:00:00.000Z', note: null, amount: '10.00' }
    for (const kind of ['payment_reversal_asked', 'payment_reversed']) {
      expect(billEvent.safeParse({ ...e, kind }).success).toBe(true)
    }
    const ended = { ...e, kind: 'payment_reversal_ended', ended: 'rejected' }
    expect(billEvent.parse(ended).ended).toBe('rejected')
  })
})
