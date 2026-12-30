import { describe, expect, it } from 'vitest'
import { accountLabel } from './use-account-actions'

// Finance slice 11: the label Bank accounts' menu, toasts and confirms use.

describe('accountLabel', () => {
  it('names a bank by its last four digits and a gateway by its own name', () => {
    const account = { kind: 'bank' as const, bankName: 'Wema Bank', accountName: 'VGD' }
    expect(accountLabel({ ...account, accountNumber: '0123456789' })).toBe('Wema Bank ··6789')
    expect(
      accountLabel({
        kind: 'gateway',
        bankName: 'Paystack',
        accountName: 'Paystack · Victoria Gardens Dev. Ltd',
        accountNumber: null,
      }),
    ).toBe('Paystack · Victoria Gardens Dev. Ltd')
  })
})
