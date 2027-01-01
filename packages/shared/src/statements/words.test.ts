import { expect, it } from 'vitest'
import { balanceCheckWords, checkWords, lineMovedWords, proposalWords } from './words'

it('says what a proposal found', () => {
  expect(proposalWords('already_recorded', { receipt: 'RCT-0031' })).toBe(
    'Already recorded · RCT-0031',
  )
  expect(proposalWords('exact', { sale: 'SUB-0142', covers: 'instalment 4' })).toBe(
    'Exact · SUB-0142 · instalment 4',
  )
  expect(proposalWords('settlement', { settledOn: '2027-01-02' })).toBe(
    'Paystack settlement · 2 Jan 2027',
  )
})

it('names the two receipts a Check could be, and a settlement posted elsewhere', () => {
  expect(checkWords({ why: 'two_receipts', receipts: ['RCT-0031', 'RCT-0035'] })).toBe(
    'RCT-0031 or RCT-0035 could be this line.',
  )
  expect(
    checkWords({ why: 'settlement_elsewhere', paystackId: '3090024', account: 'Access ··1234' }),
  ).toContain('posted to Access ··1234')
})

it('says the balance check in the chip words', () => {
  expect(balanceCheckWords({ state: 'differs', difference: '-45000.00', currency: 'NGN' })).toBe(
    'Differs by ₦45,000.00',
  )
  expect(balanceCheckWords({ state: 'agrees', difference: '0.00', currency: 'NGN' })).toBe(
    'Agrees with the bank',
  )
})

it('says when a receipt is dated later than the bank day', () => {
  expect(
    lineMovedWords('Wema Bank ··6789', '2026-10-28', '2026-11-01', 'October 2026 is locked'),
  ).toBe(
    'Paid into Wema Bank ··6789 on 28 Oct 2026 · dated 1 Nov 2026 because October 2026 is locked',
  )
  expect(lineMovedWords('Wema Bank ··6789', '2026-10-28', '2026-10-28', null)).toBeNull()
})
