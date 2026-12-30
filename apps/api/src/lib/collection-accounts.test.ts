import { describe, expect, it } from 'vitest'
import { bankNumber, rawAccountLabel } from './collection-accounts'

// The label every raw-SQL reader of collection accounts uses (Finance slice 11 plan §5): bill
// payments, remittances, the remittance reversal approval, journal lines and the chart.

describe('rawAccountLabel', () => {
  it('labels a bank by its number’s tail and a gateway by its own name', () => {
    expect(
      rawAccountLabel({
        kind: 'bank',
        bank_name: 'Wema Bank',
        account_name: 'Collections',
        account_number: '0123456789',
      }),
    ).toBe('Wema Bank ··6789')
    expect(
      rawAccountLabel({
        kind: 'gateway',
        bank_name: 'Paystack',
        account_name: 'Paystack · Victoria Gardens Dev. Ltd',
        account_number: null,
      }),
    ).toBe('Paystack · Victoria Gardens Dev. Ltd')
  })

  it('bankNumber fails loudly when a gateway reaches a bank-only reader', () => {
    expect(bankNumber({ accountNumber: '0123456789' })).toBe('0123456789')
    expect(() => bankNumber({ accountNumber: null })).toThrow('bank-only reader')
  })
})
