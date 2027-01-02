import { OWN_ACCOUNT_AFTER_BANKS, VIRTUAL_ACCOUNT_HEADING } from '@vento/shared'
import { createElement, Fragment } from 'react'
import { describe, expect, it } from 'vitest'
import { pdfText } from '@/test/pdf-text'
import { PayAccounts } from './letter-parts'

// The payment reference goes right under the company's bank accounts (J-FIN-02), whatever else
// the letter prints, so a buyer pays the bank with it rather than their own Paystack account.
const REF = 'Payment reference: SUB0142T.'
const wema = { bankName: 'Wema Bank', accountName: 'Adebayo Homes', accountNumber: '0123456789' }
const own = {
  bankName: 'Paystack-Titan',
  accountName: 'Adaeze Okafor',
  accountNumber: '9912345678',
  kind: 'virtual' as const,
}
const text = (accounts: Parameters<typeof PayAccounts>[0]['accounts']) =>
  pdfText(createElement(Fragment, null, createElement(PayAccounts, { accounts, reference: REF })))

describe('where the payment reference prints', () => {
  it('banks only: after the banks', () => {
    const t = text([wema])
    expect(t.indexOf(REF)).toBeGreaterThan(t.indexOf(wema.accountNumber))
  })

  it('banks then the buyer’s own account: between the two', () => {
    const t = text([wema, own])
    expect(t.indexOf(REF)).toBeGreaterThan(t.indexOf(wema.accountNumber))
    expect(t.indexOf(REF)).toBeLessThan(t.indexOf(OWN_ACCOUNT_AFTER_BANKS))
    expect(t.indexOf(REF)).toBeLessThan(t.indexOf(own.accountNumber))
  })

  it('a snapshot from before bank first (own account first): still after the banks', () => {
    const t = text([own, wema])
    expect(t.indexOf(VIRTUAL_ACCOUNT_HEADING)).toBeLessThan(t.indexOf(wema.accountNumber))
    expect(t.indexOf(REF)).toBeGreaterThan(t.indexOf(wema.accountNumber))
  })
})
