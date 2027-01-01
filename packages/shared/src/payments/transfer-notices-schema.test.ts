import { describe, expect, it } from 'vitest'
import { addDays } from '../projects/days'
import { recordReceiptInput } from './receipts-schema'
import { ALREADY_SENT_LINE, type ReminderFacts, reminderMessage } from './reminder-words'
import {
  checkSentForm,
  closeTransferNoticeInput,
  readSentAmount,
  sentOnBounds,
  TRANSFER_NOTICE_WORDS as W,
} from './transfer-notices-schema'

// "I've sent it" (three ways to get paid B3a): the form's rules as the page and API share them,
// relative to any today.

const TODAY = '2027-03-15'
const form = (o: Partial<{ amount: string; sentOn: string; bankReference: string }> = {}) => ({
  amount: '2,479,167.00',
  sentOn: TODAY,
  bankReference: '',
  ...o,
})
const at = { today: TODAY, max: '85000000.00', currency: 'NGN' as const }

describe('the sent form', () => {
  it('reads amounts exactly in the sale currency, never as a float', () => {
    const ok = (amount: string) => ({ ok: true, amount })
    const no = (why: string) => ({ ok: false, why })
    expect(readSentAmount('₦2,479,167.00', 'NGN')).toEqual(ok('2479167.00'))
    expect(readSentAmount('N 2479167', 'NGN')).toEqual(ok('2479167.00'))
    expect(readSentAmount('$ 12,500', 'USD')).toEqual(ok('12500.00'))
    expect(readSentAmount('GBP 0.1', 'GBP')).toEqual(ok('0.10'))
    // Another currency's sign is refused, never read as this sale's money.
    expect(readSentAmount('₦100', 'GBP')).toEqual(no('other_currency'))
    expect(readSentAmount('$100', 'NGN')).toEqual(no('other_currency'))
    // Commas only between groups of three: "1,5" may mean 1.5.
    for (const bad of ['1,5', '12,34,567', '0.105', '-5', '1e5', '']) {
      expect(readSentAmount(bad, 'NGN')).toEqual(no('unreadable'))
    }
  })

  it('takes today back to 30 days, and nothing outside', () => {
    expect(sentOnBounds(TODAY)).toEqual({ min: addDays(TODAY, -30), max: TODAY })
    expect(checkSentForm(form({ sentOn: addDays(TODAY, -30) }), at).ok).toBe(true)
    expect(checkSentForm(form({ sentOn: addDays(TODAY, -31) }), at)).toMatchObject({
      ok: false,
      field: 'sentOn',
      message: W.dateTooOld,
    })
    expect(checkSentForm(form({ sentOn: addDays(TODAY, 1) }), at)).toMatchObject({
      field: 'sentOn',
      message: W.dateFuture,
    })
  })

  it('refuses zero, more than the balance and a bad reference, each with its own words', () => {
    expect(checkSentForm(form({ amount: '0' }), at)).toMatchObject({ message: W.amountZero })
    expect(checkSentForm(form({ amount: '85,000,000.01' }), at)).toMatchObject({ field: 'amount' })
    expect(checkSentForm(form({ amount: '£5' }), at)).toMatchObject({
      message: 'This sale is in Nigerian naira. Enter the amount in ₦.',
    })
    const ref = (bankReference: string) => checkSentForm(form({ bankReference }), at)
    expect(ref('x'.repeat(41))).toMatchObject({ message: W.referenceTooLong })
    expect(ref('FT\t123')).toMatchObject({ message: W.referenceHidden })
    expect(ref('FT<123>')).toMatchObject({ message: W.referenceCharacters })
    expect(ref('  FT-123/A_b.c ')).toEqual({
      ok: true,
      amount: '2479167.00',
      sentOn: TODAY,
      bankReference: 'FT-123/A_b.c',
    })
  })

  it('says the date with its year, on one line', () => {
    expect(W.told('₦2,479,167.00', '2026-12-30')).toBe(
      'You told us about ₦2,479,167.00 on 30\u00a0Dec\u00a02026.',
    )
  })
})

describe('not in the bank', () => {
  const id = '01936f1e-8b2a-7c3d-9e4f-000000000009'
  it('takes a fixed reason and an optional note with no link, address or account number', () => {
    expect(closeTransferNoticeInput.safeParse({ id, reason: 'send_proof' }).success).toBe(true)
    expect(closeTransferNoticeInput.safeParse({ id, reason: 'Not in Wema' }).success).toBe(false)
    const note = (n: string) =>
      closeTransferNoticeInput.safeParse({ id, reason: 'send_proof', note: n })
    expect(note('Checked Wema twice').success).toBe(true)
    for (const bad of ['see https://x.example', 'mail ada@x.example', 'pay 0123 456 789', 'no']) {
      expect(note(bad).success).toBe(false)
    }
  })
})

describe('a receipt from a notice', () => {
  const base = {
    subscriptionId: '01936f1e-8b2a-7c3d-9e4f-000000000001',
    amount: '2479167.00',
    currency: 'NGN',
    receivedOn: TODAY,
    method: 'bank_transfer',
    collectionAccountId: '01936f1e-8b2a-7c3d-9e4f-000000000002',
    expectedAllocation: 'x',
    emailReceipt: true,
  }
  const notice = '01936f1e-8b2a-7c3d-9e4f-000000000003'
  it('needs the notice and the seen-in-bank tick together', () => {
    expect(recordReceiptInput.safeParse(base).success).toBe(true)
    expect(recordReceiptInput.safeParse({ ...base, transferNoticeId: notice }).success).toBe(false)
    expect(recordReceiptInput.safeParse({ ...base, seenInBank: true }).success).toBe(false)
    expect(
      recordReceiptInput.safeParse({ ...base, transferNoticeId: notice, seenInBank: true }).success,
    ).toBe(true)
  })
})

describe('a reminder while a notice waits', () => {
  const facts: ReminderFacts = {
    version: 1,
    wording: 'before_due',
    subscriptionNumber: 'SUB-0142',
    unitNumber: 'B12',
    projectName: 'Lekki Gardens',
    companyName: 'Victoria Gardens Dev. Ltd',
    currency: 'NGN',
    rows: [
      {
        id: '01936f1e-8b2a-7c3d-9e4f-000000000004',
        label: 'Instalment 4',
        dueOn: TODAY,
        owing: '2479167.00',
        status: 'due',
      },
    ],
    overdue: null,
    account: null,
    narration: 'SUB-0142',
  }
  const input = {
    buyerName: 'Ada Obi',
    buyerKind: 'individual' as const,
    organizationName: 'VG',
    replies: true,
  }
  it('says it can be ignored, instead of asking for the transfer reference', () => {
    const sent = reminderMessage({ ...input, facts: { ...facts, sentNotice: true } }, TODAY).lines
    expect(sent).toContain(ALREADY_SENT_LINE)
    expect(sent.join(' ')).not.toContain('Already paid?')
    const plain = reminderMessage({ ...input, facts }, TODAY).lines
    expect(plain).not.toContain(ALREADY_SENT_LINE)
  })
})
