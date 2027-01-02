import { describe, expect, it } from 'vitest'
import { APPROVAL_ACTIONS } from '../approvals/catalog'
import {
  BANK_ACCOUNT_SHOW_ACTION,
  maskedNumberChange,
  shownChange,
  waitingForWords,
} from './account-approval'

// B7 (decision 0098): the Owner approves what buyers would see, never on one person's word.

describe('finance.bank_account.show in the catalog', () => {
  it('is the Owner by default, refused with no rule, the only owner goes ahead', () => {
    expect(APPROVAL_ACTIONS[BANK_ACCOUNT_SHOW_ACTION]).toMatchObject({
      module: 'finance',
      companyLevel: true,
      whenNoRule: 'refuse',
      whenNoApprover: 'sole_owner',
      hasAmount: false,
      defaults: [{ minAmount: null, steps: [['owner']] }],
    })
  })
})

describe('shownChange (what needs the Owner)', () => {
  const wema = {
    bankName: 'Wema Bank',
    accountName: 'Collections',
    accountNumber: '0123456789',
    currency: 'NGN',
    showOnLetters: true,
  }
  it('needs the Owner to add, change or turn on, never to turn off or edit a hidden one', () => {
    expect(shownChange(null, wema)).toBe('added')
    expect(shownChange({ ...wema, showOnLetters: false }, wema)).toBe('shown')
    expect(shownChange(wema, { ...wema, bankName: 'Access Bank' })).toBe('changed')
    expect(shownChange(wema, { ...wema, currency: 'USD' })).toBe('changed')
    expect(shownChange(wema, { ...wema, showOnLetters: false })).toBeNull()
    const hidden = { ...wema, showOnLetters: false }
    expect(shownChange(hidden, { ...hidden, accountNumber: '0123456780' })).toBeNull()
    // Spaces typed between digit groups aren't a change.
    expect(shownChange(wema, { ...wema, accountNumber: '0123 456 789' })).toBeNull()
  })

  it('says who it waits for', () => {
    expect(waitingForWords('Owner')).toBe('Waiting for the Owner')
    expect(waitingForWords('Owner or Admin')).toBe('Waiting for Owner or Admin')
  })
})

describe('maskedNumberChange (security L2)', () => {
  it('says so when two numbers end in the same four digits', () => {
    expect(maskedNumberChange('0123456789', '0123406789')).toEqual({
      before: '··6789',
      after: 'changed (ends 6789 both times — check it in the app)',
    })
  })
  it('gives the last four of each otherwise', () => {
    expect(maskedNumberChange('0123456789', '0123456780')).toEqual({
      before: '··6789',
      after: '··6780',
    })
  })
})
