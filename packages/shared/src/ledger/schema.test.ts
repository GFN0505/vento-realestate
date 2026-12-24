import { describe, expect, it } from 'vitest'
import { createAccountInput, listChartInput } from './schema'
import { codeRangeMessage, codeTakenMessage, roleAccountMessage } from './words'

// The chart contract's edge rules (Finance slice 2 plan §4) and its refusal words.

const add = { code: '6150', name: 'Site insurance', class: 'expense', subtype: 'operating_expense' }

const issue = (input: unknown) => createAccountInput.safeParse(input).error?.issues[0]?.message

describe('chart schemas', () => {
  it('accepts 6150 Site insurance and trims the name', () => {
    expect(createAccountInput.parse({ ...add, name: ' Site insurance ' }).name).toBe(
      'Site insurance',
    )
  })

  it('refuses codes that aren’t four digits starting 1 to 8, and bank suffixes', () => {
    expect(issue({ ...add, code: '615' })).toBe('Enter a 4-digit code, like 6150')
    expect(issue({ ...add, code: '1100-01' })).toBe('Enter a 4-digit code, like 6150')
    expect(issue({ ...add, code: '9150' })).toBe('Codes start with 1 to 8')
  })

  it('refuses a type from another class and a one-letter name', () => {
    expect(issue({ ...add, subtype: 'revenue' })).toBe('Pick a type in this class')
    expect(issue({ ...add, name: 'S' })).toBe('Enter the account name')
  })

  it('pages the chart 100 at a time, the shared cap', () => {
    expect(listChartInput.parse({})).toMatchObject({ page: 1, pageSize: 100, show: 'active' })
    expect(listChartInput.safeParse({ pageSize: 101 }).success).toBe(false)
  })

  it('says what was refused in plain words', () => {
    expect(codeRangeMessage('6150', 'expense')).toBe(
      'Codes starting 6 are costs. Pick Costs or another code.',
    )
    expect(codeTakenMessage('6150', 'Insurance')).toBe('Code 6150 is already used by Insurance.')
    expect(roleAccountMessage('contract_liability')).toBe(
      'Vento Real Estate posts buyer money held here, so it stays.',
    )
  })
})
