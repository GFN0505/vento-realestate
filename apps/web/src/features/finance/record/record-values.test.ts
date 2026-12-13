import type { ReceiptDraft } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  amlNotice,
  confirmLabel,
  holdLikely,
  parseRecord,
  previewOf,
  startValues,
} from './record-values'

const SUB = '0190c0de-0000-7000-8000-0000000000a1'
const ACCOUNT = '0190c0de-0000-7000-8000-0000000000b1'
const KEY = '0190c0de-0000-7000-8000-0000000000c1'

function row(
  id: string,
  kind: 'deposit' | 'charge' | 'instalment',
  position: number,
  dueOn: string,
  amount: string,
  paid = '0.00',
) {
  return {
    id: `0190c0de-0000-7000-8000-00000000000${id}`,
    position,
    kind,
    instalmentNumber: kind === 'instalment' ? position - 2 : null,
    label:
      kind === 'deposit'
        ? 'Deposit'
        : kind === 'charge'
          ? 'Legal fee'
          : `Instalment ${position - 2}`,
    dueOn,
    amount,
    currency: 'NGN' as const,
    paid,
    status: 'upcoming' as const,
  }
}

const draft = {
  subscription: {
    id: SUB,
    number: 'SUB-0142',
    status: 'offered',
    buyerName: 'Adaeze Okonkwo',
    unitNumber: 'A-14',
    projectName: 'Victoria Gardens Phase 2',
    entityId: '0190c0de-0000-7000-8000-0000000000d1',
    entityName: 'Victoria Gardens Dev. Ltd',
    createdOn: '2026-12-07',
  },
  currency: 'NGN',
  money: {} as ReceiptDraft['money'],
  rows: [
    row('1', 'deposit', 1, '2026-12-14', '25500000.00'),
    row('2', 'charge', 2, '2026-12-14', '4250000.00'),
    row('3', 'instalment', 3, '2027-01-14', '2479167.00'),
  ],
  accounts: [
    {
      id: ACCOUNT,
      bankName: 'Wema Bank',
      accountName: 'VG',
      accountNumber: '0123456789',
      currency: 'NGN',
    },
  ],
  defaultMethod: 'bank_transfer',
  buyerEmail: 'a••••@gmail.com',
  lastRate: null,
  cashRule: { limitNgn: '5000000.00', verified: false },
} satisfies ReceiptDraft

const TODAY = '2026-12-13'
const start = startValues(draft, TODAY, ACCOUNT)

describe('Record receipt values', () => {
  it('starts on today, the draft method and the remembered account, emailing when there is an email', () => {
    expect(start).toMatchObject({
      receivedOn: TODAY,
      method: 'bank_transfer',
      collectionAccountId: ACCOUNT,
      emailReceipt: true,
      fx: null,
    })
  })

  it('previews the deposit, then the charge due with it, then credit beyond the balance', () => {
    const preview = previewOf(draft, { amount: '32250000' })
    expect(preview?.lines.map((l) => [l.label, l.amount, l.leftAfter])).toEqual([
      ['Deposit', '25500000.00', '0.00'],
      ['Legal fee', '4250000.00', '0.00'],
      ['Instalment 1', '2479167.00', '0.00'],
    ])
    expect(preview?.credit).toBe('20833.00')
  })

  it('has no preview without an amount above zero', () => {
    expect(previewOf(draft, { amount: '' })).toBeNull()
    expect(previewOf(draft, { amount: '0' })).toBeNull()
  })

  it('names the amount on the button, and the hold for cash at the limit', () => {
    expect(confirmLabel(draft, { ...start, amount: '29750000' })).toBe(
      'Record ₦29,750,000.00 receipt',
    )
    const cash = { ...start, amount: '5000000', method: 'cash' as const }
    expect(holdLikely(draft, cash)).toBe(true)
    expect(confirmLabel(draft, cash)).toBe('Record and hold for review')
    expect(holdLikely(draft, { ...cash, amount: '4999999.99' })).toBe(false)
  })

  it('holds every cash receipt on a day with no rule', () => {
    const noRule = { ...draft, cashRule: null }
    expect(holdLikely(noRule, { ...start, amount: '10', method: 'cash' })).toBe(true)
    expect(amlNotice(noRule)).toMatch(
      /^Every cash receipt is held for AML review\. It counts on Adaeze's/,
    )
  })

  it('sends the confirmed digest and the sheet key, and asks for the amount in plain words', () => {
    const ok = parseRecord(
      draft,
      { ...start, amount: '29750000' },
      { requestKey: KEY, duplicateOf: null, today: TODAY },
    )
    expect(ok).toMatchObject({ ok: true, input: { amount: '29750000.00', requestKey: KEY } })
    if (ok.ok) expect(ok.input.expectedAllocation).toContain('credit:0.00')
    const empty = parseRecord(draft, start, { requestKey: KEY, duplicateOf: null, today: TODAY })
    expect(empty).toMatchObject({ ok: false, problems: { amount: 'Enter the amount received' } })
  })

  it('shows a foreign amount with its naira at the typed rate', () => {
    const gbp = {
      ...draft,
      currency: 'GBP' as const,
      lastRate: { rate: '1960.000000', source: 'cbn_official' as const, date: '2026-12-07' },
    }
    const v = startValues(gbp, TODAY, ACCOUNT)
    expect(v.fx).toEqual({ rate: '1960', source: 'cbn_official', date: '2026-12-07' })
    expect(confirmLabel(gbp, { ...v, amount: '12600' })).toBe(
      'Record £12,600.00 (≈ ₦24,696,000) receipt',
    )
  })
})
