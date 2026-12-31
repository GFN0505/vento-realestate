import { describe, expect, it } from 'vitest'
import { chartChips, companiesLine, rolesLine } from './chart-words'

const companies = [
  { id: 'v', name: 'Victoria Gardens Dev. Ltd' },
  { id: 'p', name: 'Parkview Residences SPV Ltd' },
  { id: 'l', name: 'Lekki Pearl Estates Ltd' },
  { id: 'i', name: 'Ikoyi Crest Ltd' },
]
const plain = { off: [] as string[], bankAccount: null }

describe('Chart of accounts words', () => {
  it('says how many companies have an account on', () => {
    expect(companiesLine(plain, companies, undefined)).toBe('On in all 4')
    expect(companiesLine({ ...plain, off: ['p'] }, companies, undefined)).toBe(
      'Off in Parkview Residences SPV Ltd',
    )
    expect(companiesLine({ ...plain, off: ['p', 'i'] }, companies, undefined)).toBe(
      'Off in Parkview Residences SPV Ltd and Ikoyi Crest Ltd',
    )
    expect(companiesLine({ ...plain, off: ['p', 'i', 'l'] }, companies, undefined)).toBe(
      'On in 1 of 4',
    )
    expect(companiesLine({ ...plain, off: ['v', 'p', 'l', 'i'] }, companies, undefined)).toBe(
      'Off in all 4',
    )
    expect(companiesLine(plain, companies.slice(0, 1), undefined)).toBe('On')
  })

  it('says On or Off for the chosen company', () => {
    expect(companiesLine({ ...plain, off: ['p'] }, companies, 'p')).toBe('Off')
    expect(companiesLine({ ...plain, off: ['p'] }, companies, 'v')).toBe('On')
  })

  it('names the one company of a bank account’s own account', () => {
    const bank = {
      off: [],
      bankAccount: { id: 'b', entityId: 'p', label: 'Wema Bank ··6789', gateway: false },
    }
    expect(companiesLine(bank, companies, undefined)).toBe('Parkview Residences SPV Ltd only')
  })

  it('says what Vento Real Estate posts to an account, unless the name already does', () => {
    expect(rolesLine(['refunds_payable'], 'Refunds payable')).toBe(
      'Used for refunds owed to buyers',
    )
    expect(rolesLine(['contract_liability', 'buyer_charges_held'], 'Money held')).toBe(
      'Used for buyer money held and buyer charges held',
    )
    expect(rolesLine(['contract_liability'], 'Buyer money held')).toBeNull()
    expect(rolesLine(['salaries'], 'Salaries and wages')).toBeNull()
    expect(rolesLine([], 'Marketing')).toBeNull()
  })

  it('counts the chips once the list has answered', () => {
    expect(chartChips({ active: 64, archived: 2 }).map((c) => c.label)).toEqual([
      'Active · 64',
      'Archived · 2',
      'All',
    ])
    expect(chartChips(undefined)[0]?.label).toBe('Active')
  })
})
