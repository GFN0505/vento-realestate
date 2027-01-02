import { NUBAN_MESSAGE } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { ABROAD, changeOf, newAccount, parseNewAccount, sameAccount } from './account-values'

const COMPANY = '0190c0de-0000-7000-8000-000000000001'

const wema = {
  ...newAccount(COMPANY),
  bankCode: '035',
  accountName: 'Victoria Gardens Dev. Ltd',
  accountNumber: '0123 456 789',
}

describe('collection account values', () => {
  it('takes the bank name from the list and drops the spaces in the number', () => {
    const parsed = parseNewAccount(wema)
    expect(parsed).toMatchObject({ ok: true, input: { bankCode: '035', bankName: 'Wema Bank' } })
  })

  it('asks for the bank before anything about its name', () => {
    const parsed = parseNewAccount({ ...wema, bankCode: '' })
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.problems.bankCode).toBe('Pick the bank')
    expect(parsed.problems.bankName).toBeUndefined()
  })

  it('says a Nigerian number has 10 digits', () => {
    const parsed = parseNewAccount({ ...wema, accountNumber: '12345' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.problems.accountNumber).toBe(NUBAN_MESSAGE)
  })

  it('takes a typed bank abroad with an IBAN-sized number', () => {
    const parsed = parseNewAccount({
      ...wema,
      bankCode: ABROAD,
      bankName: 'Barclays UK',
      accountNumber: 'gb29 nwbk 6016 1331 9268 19',
      currency: 'GBP',
    })
    expect(parsed).toMatchObject({
      ok: true,
      input: { bankCode: null, bankName: 'Barclays UK', accountNumber: 'GB29NWBK60161331926819' },
    })
  })

  it('asks for the company when none is picked', () => {
    const parsed = parseNewAccount({ ...wema, entityId: '' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.problems.entityId).toBe('Pick the company')
  })

  it('treats spaces in the number as no change', () => {
    expect(sameAccount(wema, { ...wema, accountNumber: '0123456789' })).toBe(true)
    expect(sameAccount(wema, { ...wema, showOnLetters: false })).toBe(false)
  })
})

describe("what needs the Owner's approval (B7)", () => {
  const saved = {
    bankName: 'Wema Bank',
    accountName: 'Victoria Gardens Dev. Ltd',
    accountNumber: '0123456789',
    currency: 'NGN' as const,
    showOnLetters: true,
  }
  it('asks for a new shown account, a changed number and turning it on', () => {
    expect(changeOf(wema, null)).toBe('added')
    expect(changeOf({ ...wema, accountNumber: '0123456780' }, saved)).toBe('changed')
    expect(changeOf(wema, { ...saved, showOnLetters: false })).toBe('shown')
  })

  it('saves at once when hidden, turned off, or unchanged', () => {
    expect(changeOf({ ...wema, showOnLetters: false }, null)).toBeNull()
    expect(changeOf({ ...wema, showOnLetters: false }, saved)).toBeNull()
    expect(changeOf(wema, saved)).toBeNull()
  })
})
