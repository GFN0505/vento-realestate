import { describe, expect, it } from 'vitest'
import { account, BANK_NGN, HELD, PARKVIEW, VICTORIA, WEMA } from '../chart/chart.fixture'
import { lineAccount, typeable, typeableIn } from './line-accounts'

describe('the accounts a typed opening line can use', () => {
  it('leaves out control accounts and their children, from the server’s own flags', () => {
    expect(typeable(HELD, VICTORIA)).toBe(false)
    const child = account(20, { code: '2200-01', underControl: true })
    expect(typeable(child, VICTORIA)).toBe(false)
  })

  it('reads the dimensions an account needs from its row, not the template', () => {
    const phase = account(21, { code: '9999', requiredDimensions: ['phase'] })
    expect(typeable(phase, VICTORIA)).toBe(false)
    const project = account(22, { code: '9998', requiredDimensions: ['project'] })
    expect(typeable(project, VICTORIA)).toBe(true)
    expect(lineAccount(project).needsProject).toBe(true)
  })

  it('offers a bank account’s own only in its company', () => {
    expect(typeable(WEMA, VICTORIA)).toBe(true)
    expect(typeable(WEMA, PARKVIEW)).toBe(false)
  })

  it('offers control accounts to a manual journal by someone with Accounting approve', () => {
    const payables = account(23, { code: '2100', name: 'Trade payables', isControl: true })
    expect(typeable(payables, VICTORIA)).toBe(false)
    expect(typeable(payables, VICTORIA, true)).toBe(true)
    expect(lineAccount(payables).control).toBe(true)
  })

  it('offers the company’s own Paystack clearing child to opening balances only', () => {
    const gateway = account(25, {
      code: '1180-01',
      name: 'Paystack clearing · Victoria Gardens',
      underControl: true,
      requiredDimensions: ['bank_account'],
      bankAccount: { id: 'g', entityId: VICTORIA, label: 'Paystack · Victoria', gateway: true },
    })
    expect(typeable(gateway, VICTORIA, false, true)).toBe(true)
    expect(typeable(gateway, VICTORIA)).toBe(false)
    expect(typeable(gateway, PARKVIEW, false, true)).toBe(false)
  })

  it('never offers an account needing a sale, even to someone with Accounting approve', () => {
    const sale = account(24, { isControl: true, requiredDimensions: ['subscription'] })
    expect(typeable(sale, VICTORIA, true)).toBe(false)
  })
})

describe('bank parents', () => {
  it('leaves out 1100 when a bank account sits under it, keeping the bank account', () => {
    const ids = typeableIn([BANK_NGN, WEMA], VICTORIA).map((a) => a.code)
    expect(ids).toEqual(['1100-01'])
  })

  it('keeps a bank parent with no bank account under it', () => {
    expect(typeableIn([BANK_NGN], VICTORIA).map((a) => a.code)).toEqual(['1100'])
  })
})
