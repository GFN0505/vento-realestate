import { describe, expect, it } from 'vitest'
import { CHART_TEMPLATE, CHART_TEMPLATE_VERSION, INTERCOMPANY_SUBTYPES } from './chart-template'
import {
  ACCOUNT_CODE_PATTERN,
  ACCOUNT_SUBTYPE_CLASS,
  BANK_PARENT_ROLE,
  CLASS_OF_FIRST_DIGIT,
  POSTING_ROLES,
} from './enums'

const byCode = new Map(CHART_TEMPLATE.map((t) => [t.code, t]))
const holderOf = (role: string) => CHART_TEMPLATE.filter((t) => t.roles?.includes(role as never))

describe('chart template v3', () => {
  it('has about 60 accounts, each code unique and four digits', () => {
    expect(CHART_TEMPLATE.length).toBeGreaterThanOrEqual(55)
    expect(CHART_TEMPLATE.length).toBeLessThanOrEqual(70)
    expect(byCode.size).toBe(CHART_TEMPLATE.length)
    for (const t of CHART_TEMPLATE) expect(t.code).toMatch(/^[0-9]{4}$/)
    for (const t of CHART_TEMPLATE) expect(t.code).toMatch(ACCOUNT_CODE_PATTERN)
  })

  it('keeps each account in the class its first digit names', () => {
    for (const t of CHART_TEMPLATE) {
      expect(ACCOUNT_SUBTYPE_CLASS[t.subtype], t.code).toBe(CLASS_OF_FIRST_DIGIT[t.code[0] ?? ''])
    }
  })

  it('maps every posting role to exactly one account', () => {
    for (const role of POSTING_ROLES) expect(holderOf(role).length, role).toBe(1)
  })

  it('puts bank accounts under 1100 and 1150, and posts sales money to control accounts', () => {
    expect(holderOf(BANK_PARENT_ROLE.ngn)[0]?.code).toBe('1100')
    expect(holderOf(BANK_PARENT_ROLE.foreign)[0]?.code).toBe('1150')
    for (const code of ['2200', '2210', '2220']) {
      expect(byCode.get(code)).toMatchObject({
        isControl: true,
        requiredDimensions: ['subscription'],
      })
    }
    expect(byCode.get('1420')?.requiredDimensions).toEqual(['project'])
    expect(byCode.get('2120')?.requiredDimensions).toEqual(['contact', 'project'])
  })

  it('asks for the other company on due from and due to related companies (version 2)', () => {
    for (const code of ['1710', '2510']) {
      expect(byCode.get(code)?.requiredDimensions, code).toEqual(['counterparty_entity'])
    }
    const intercompany = CHART_TEMPLATE.filter((t) => INTERCOMPANY_SUBTYPES.includes(t.subtype))
    expect(intercompany.map((t) => t.code)).toEqual(['1710', '2510'])
    expect(CHART_TEMPLATE_VERSION).toBeGreaterThanOrEqual(2)
  })

  it('maps accrued expenses to 2110 for invoices from the old books (version 3)', () => {
    expect(holderOf('accrued_expenses').map((t) => t.code)).toEqual(['2110'])
    expect(CHART_TEMPLATE_VERSION).toBe(3)
  })

  it('marks 1690 Accumulated depreciation so no bill posts to it (version 3)', () => {
    expect(holderOf('accumulated_depreciation').map((t) => t.code)).toEqual(['1690'])
  })

  it('revalues only refunds payable, never buyer money held (IAS 21: non-monetary)', () => {
    expect(CHART_TEMPLATE.filter((t) => t.revalues).map((t) => t.code)).toEqual(['2220'])
  })

  it('keeps names short enough for the chart (2 to 80 characters)', () => {
    for (const t of CHART_TEMPLATE) expect(t.name.length, t.code).toBeGreaterThanOrEqual(2)
    for (const t of CHART_TEMPLATE) expect(t.name.length, t.code).toBeLessThanOrEqual(80)
  })
})
